"""LangGraph interview orchestration graph."""

import json
import logging
import os
from datetime import datetime, timezone
from itertools import pairwise

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from src.memory import build_cross_section_context, compact_phase
from src.prompts import (
    CLOSING_RULES,
    DEMO_RULES,
    NEW_PHASE_RULES,
    build_jd_targeted_prompt,
    build_resume_based_prompt,
    build_system_prompt,
)
from src.services.llm import create_llm, invoke_live, spoken_text
from src.state import (
    DEMO_PHASE_CONFIG,
    PHASE_CONFIG,
    PHASES,
    QUICK_DEMO_PHASE_CONFIG,
    InterviewState,
)
from src.tools import ALL_TOOLS

log = logging.getLogger("bodhi.graph")


def _phase_config(state: dict) -> dict:
    """Question limits for the current phase in this kind of session."""
    configs = (
        DEMO_PHASE_CONFIG if state.get("demo_mode")
        else QUICK_DEMO_PHASE_CONFIG if state.get("quick_demo")
        else PHASE_CONFIG
    )
    return configs[state["current_phase"]]


def _at_limit(state: dict) -> bool:
    """Whether this phase's last allowed answer is in. Only the short formats
    enforce this; full interviews leave the pacing to the model.

    Counts answers, not scores: the model often doesn't score small talk.
    """
    if not (state.get("demo_mode") or state.get("quick_demo")):
        return False
    phase = state["messages"][state.get("phase_start_index", 0):]
    # An answer spoken in two halves is two messages, but follows one question.
    answers = sum(
        isinstance(a, AIMessage) and bool(spoken_text(a.content)) and isinstance(b, HumanMessage)
        for a, b in pairwise(phase)
    )
    return answers >= _phase_config(state)["max_questions"]


def _pop_next_question(state: dict, phase: str) -> str:
    """Pop the next question from the queued_questions for a given phase.
    Returns the question string, or '' if the queue is empty or missing."""
    queued = state.get("queued_questions", {})
    if not isinstance(queued, dict):
        return ""
    phase_q = queued.get(phase, [])
    if not phase_q:
        return ""
    # Pop the first question
    next_q = phase_q[0]
    # Update the queue (remove the popped question)
    new_queued = dict(queued)
    new_queued[phase] = phase_q[1:]
    state["queued_questions"] = new_queued
    log.info(f"[QUEUE] Popped question for {phase}: {next_q}")
    log.info(f"[QUEUE] Remaining {phase} questions: {len(phase_q) - 1}")
    return next_q


def _tool_results(messages: list) -> list[str]:
    """Contents of the tool messages produced by the latest model call, in order.

    A model may call several tools at once (score_answer + transition_phase is
    the common pair), and every one of them has to be applied.
    """
    results: list[str] = []
    for msg in reversed(messages):
        if not isinstance(msg, ToolMessage):
            break
        results.append(str(msg.content))
    return results[::-1]


def _process_tool_results(state: InterviewState) -> dict:
    """Graph node: apply every tool result from the last model call to the state."""
    working = dict(state)
    updates: dict = {"compact_phase": {}}
    # Score against the phase the answer belongs to, before any transition.
    order = ("SCORE:", "DIFFICULTY:", "TRANSITION:", "END:")
    for prefix in order:
        for content in _tool_results(state["messages"]):
            if not content.startswith(prefix):
                continue
            change = _apply_tool_result(working, prefix, content[len(prefix):])
            working.update(change)
            updates.update(change)
    return updates


def _apply_tool_result(state: dict, kind: str, payload: str) -> dict:
    phase = state["current_phase"]

    if kind == "TRANSITION:":
        if state.get("demo_mode"):
            # Practice sessions cover one phase, so "next phase" means finished.
            return {"should_end": True}
        # Only move forward; a repeat or backwards jump would loop the interview.
        if payload not in PHASES or PHASES.index(payload) <= PHASES.index(phase):
            log.warning("[GRAPH] Ignoring transition %s -> %s", phase, payload)
            return {}
        next_q = _pop_next_question(state, payload)
        log.info("[GRAPH] Phase transition %s -> %s", phase, payload)
        return {
            "current_phase": payload,
            "target_question": next_q,
            "queued_questions": state.get("queued_questions", {}),
            "phase_question_count": 0,
            "phase_start_time": datetime.now(timezone.utc).isoformat(),
            "pending_probe": "",
            "compact_phase": {"phase": phase, "start": state.get("phase_start_index", 0)},
            "phase_start_index": len(state["messages"]),
        }

    if kind == "SCORE:":
        score = json.loads(payload)
        count = state.get("phase_question_count", 0) + 1
        scores = dict(state.get("phase_scores") or {})
        prev = scores.get(phase) or {}
        scores[phase] = {
            "total_score": prev.get("total_score", 0) + score["composite"],
            "questions": prev.get("questions", 0) + 1,
            "feedback": [*prev.get("feedback", []), score["feedback"]],
        }
        change = {
            "phase_scores": scores,
            "phase_question_count": count,
            "pending_probe": score["probe_reason"],
            "answer_scores": [
                *(state.get("answer_scores") or []),
                {
                    **score,
                    "phase": phase,
                    "question_num": count,
                    "probed": bool(score["probe_reason"]),
                },
            ],
        }
        if not score["probe_reason"]:
            change["target_question"] = _pop_next_question(state, phase)
            change["queued_questions"] = state.get("queued_questions", {})
        if _at_limit(state):
            if state.get("demo_mode") or phase == PHASES[-1]:
                change["should_end"] = True
            else:
                following = PHASES[PHASES.index(phase) + 1]
                change |= _apply_tool_result({**state, **change}, "TRANSITION:", following)
        log.info("[GRAPH] Scored %s Q%d: %s", phase, count, score["composite"])
        return change

    if kind == "DIFFICULTY:":
        step = 1 if payload == "up" else -1
        return {"difficulty_level": max(1, min(5, state.get("difficulty_level", 3) + step))}

    return {"should_end": True}  # END:


def _compact_memory_node(state: InterviewState) -> dict:
    """Graph node: summarise the phase that just ended for use in later phases."""
    ended = state["compact_phase"]
    try:
        memory = compact_phase(
            ended["phase"],
            state["messages"][ended["start"]:],
            create_llm(),
        )
    except Exception as e:
        log.error("[GRAPH] Memory compaction failed for '%s': %s", ended["phase"], e)
        return {}
    return {"phase_memories": {**(state.get("phase_memories") or {}), ended["phase"]: memory}}


def create_durable_checkpointer(database_url: str | None):
    """Build a Postgres-backed checkpointer so interview state survives restarts
    and can be shared across multiple workers/containers.

    Returns None (caller should fall back to in-memory) if the optional
    dependencies aren't installed or the connection can't be established — the
    app must still boot. Install 'langgraph-checkpoint-postgres' and
    'psycopg[binary,pool]' to enable durable state.
    """
    if not database_url:
        return None
    # Opt-in: one more database pool, and only needed to survive restarts.
    if os.getenv("DURABLE_CHECKPOINTER", "").strip().lower() not in ("1", "true", "yes"):
        log.info(
            "Using in-memory interview state; restarts end live interviews. "
            "Set DURABLE_CHECKPOINTER=true to persist it."
        )
        return None
    try:
        from langgraph.checkpoint.postgres import PostgresSaver
        from psycopg_pool import ConnectionPool
    except ImportError as e:
        log.warning(
            "Durable checkpointer unavailable (%s); using in-memory state. "
            "Interview sessions will be LOST on restart and cannot be shared "
            "across workers. Install langgraph-checkpoint-postgres + psycopg[pool].",
            e,
        )
        return None
    try:
        pool = ConnectionPool(
            conninfo=database_url,
            max_size=int(os.getenv("CHECKPOINT_POOL_MAX", "10")),
            open=True,
            # NeonDB (and most managed Postgres) drop idle connections, which
            # would otherwise hand a dead connection to graph.invoke ("SSL
            # connection has been closed unexpectedly"). check_connection
            # validates each connection on checkout and discards stale ones;
            # max_lifetime/max_idle recycle them before Neon times them out.
            check=ConnectionPool.check_connection,
            max_lifetime=300,
            max_idle=120,
            kwargs={"autocommit": True},
        )
        checkpointer = PostgresSaver(pool)
        checkpointer.setup()  # idempotent — creates checkpoint tables if missing
        log.info("Using PostgresSaver for durable interview state.")
        return checkpointer
    except Exception as e:
        log.warning(
            "Failed to initialize PostgresSaver (%s); using in-memory state.", e
        )
        return None


def build_interview_graph(llm, checkpointer=None):
    """Construct and compile the interview StateGraph.

    Args:
        llm: A ChatGoogleGenerativeAI instance (from create_llm).
        checkpointer: Optional LangGraph checkpointer. If None, an in-memory
            MemorySaver is used (suitable for the CLI / tests, but NOT durable).

    Returns:
        Compiled LangGraph graph.
    """
    model_with_tools = llm.bind_tools(ALL_TOOLS)

    def interviewer_node(state: InterviewState) -> dict:
        mode = state.get("interview_mode", "standard")
        phase = state["current_phase"]
        difficulty = state["difficulty_level"]

        # Build cross-section context from compacted phase memories
        cross_context = build_cross_section_context(state.get("phase_memories", {}))
        pending_probe = state.get("pending_probe", "")

        # Phase timing info for prompt
        demo = bool(state.get("demo_mode"))
        config = _phase_config(state)
        persona = state.get("interviewer_persona") or "bodhi"
        q_count = state.get("phase_question_count", 0)
        target_q = config["target_questions"]
        max_q = config["max_questions"]

        if mode == "option_a":
            system = build_resume_based_prompt(
                candidate_profile=state.get("candidate_profile") or {},
                interviewer_persona=persona,
                current_phase=phase,
                difficulty_level=difficulty,
                cross_section_context=cross_context,
                pending_probe=pending_probe,
                questions_asked=q_count,
                target_questions=target_q,
                max_questions=max_q,
            )
        elif mode == "option_b":
            system = build_jd_targeted_prompt(
                candidate_profile=state.get("candidate_profile") or {},
                jd_context=state.get("jd_context") or "",
                gap_map=state.get("gap_map") or {},
                interviewer_persona=persona,
                current_phase=phase,
                difficulty_level=difficulty,
                cross_section_context=cross_context,
                pending_probe=pending_probe,
                questions_asked=q_count,
                target_questions=target_q,
                max_questions=max_q,
                target_question=state.get("target_question", ""),
            )
        else:
            system = build_system_prompt(
                candidate_name=state["candidate_name"],
                target_company=(
                    "the company" if state["target_company"] == "General" else state["target_company"]
                ),
                target_role=state["target_role"],
                interviewer_persona=persona,
                current_phase=phase,
                difficulty_level=difficulty,
                entity_context=state.get("entity_context", ""),
                suggested_topics=state.get("suggested_topics", ""),
                target_question=state.get("target_question", ""),
                cross_section_context=cross_context,
                pending_probe=pending_probe,
                questions_asked=q_count,
                target_questions=target_q,
                max_questions=max_q,
            )
        if demo:
            system += DEMO_RULES
        messages = list(state["messages"])
        model = model_with_tools
        start = state.get("phase_start_index", 0)
        if state.get("should_end"):
            system += CLOSING_RULES
        elif start and not any(isinstance(m, AIMessage) for m in state["messages"][start:]):
            # Said last, and without the score that ended the round: its "needs
            # probing" note otherwise wins and the old topic carries on.
            while not isinstance(messages[-1], HumanMessage):
                messages.pop()
            messages.append(HumanMessage(content=NEW_PHASE_RULES))
            # With tools on offer the model can leave a round without asking anything.
            model = llm.bind_tools(ALL_TOOLS, tool_choice="none")
        elif _at_limit(state):
            # Scoring the last answer is what moves the interview on. There is
            # nothing to score in the goodbyes.
            step = "end_interview" if phase == PHASES[-1] else "score_answer"
            model = llm.bind_tools(ALL_TOOLS, tool_choice=step)
        all_messages = [SystemMessage(content=system)] + messages
        response = invoke_live(model, all_messages)
        return {"messages": [response]}

    tool_node = ToolNode(ALL_TOOLS)

    def should_compact(state: InterviewState) -> str:
        """After process_tools, check if a phase transition just happened."""
        return "compact" if state.get("compact_phase") else "continue"

    builder = StateGraph(InterviewState)
    builder.add_node("interviewer", interviewer_node)
    builder.add_node("tools", tool_node)
    builder.add_node("process_tools", _process_tool_results)
    builder.add_node("compact_memory", _compact_memory_node)

    builder.set_entry_point("interviewer")
    # Once the interview is over the closing remark is the last word, even if the
    # model tries to call another tool.
    builder.add_conditional_edges(
        "interviewer",
        lambda state: END if state.get("should_end") else tools_condition(state),
    )
    builder.add_edge("tools", "process_tools")
    builder.add_conditional_edges(
        "process_tools",
        should_compact,
        {"compact": "compact_memory", "continue": "interviewer"},
    )
    builder.add_edge("compact_memory", "interviewer")

    if checkpointer is None:
        checkpointer = MemorySaver()
    return builder.compile(checkpointer=checkpointer)
