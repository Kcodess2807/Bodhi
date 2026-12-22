"""End-of-interview work: transcript, report, and shared-knowledge contribution."""

from __future__ import annotations

import asyncio
import logging
import os
import threading

from langchain_core.messages import AIMessage, HumanMessage

from src.cache import BodhiCache
from src.report import generate_report
from src.services.interview_setup import OPENING_MESSAGE
from src.services.llm import _extract_text
from src.storage import BodhiStorage

log = logging.getLogger("bodhi.finalize")

# Sent when the model goes quiet after a tool call. Never shown to anyone.
CONTINUE_MESSAGE = "[continue]"

_background: set[asyncio.Task] = set()
_running: set[str] = set()
_running_lock = threading.Lock()


def spoken_messages(state: dict) -> list[dict]:
    """The conversation as heard: no tool calls, no internal score payloads."""
    out: list[dict] = []
    for msg in state.get("messages", []):
        if isinstance(msg, HumanMessage):
            role = "user"
        elif isinstance(msg, AIMessage):
            role = "assistant"
        else:
            continue
        text = _extract_text(msg.content).replace("[END_INTERVIEW]", "").strip()
        if text and text not in (OPENING_MESSAGE, CONTINUE_MESSAGE):
            out.append({"role": role, "content": text})
    return out


def finalize_later(session_id: str, state: dict, storage, cache, graph) -> None:
    """Finalize off the event loop, then free the session's in-memory graph state."""
    def work():
        if finalize_session(session_id, state, storage, cache) and graph.checkpointer:
            graph.checkpointer.delete_thread(session_id)

    task = asyncio.create_task(asyncio.to_thread(work))
    _background.add(task)  # the loop only holds weak references to tasks
    task.add_done_callback(_background.discard)


def finalize_session(
    session_id: str, state: dict, storage: BodhiStorage, cache: BodhiCache | None
) -> bool:
    """Save the transcript and report. Blocking; safe to call more than once.

    Returns True once this call has made sure the report exists.

    The socket and POST /end can both ask for this when an interview finishes as
    the candidate hangs up, so only the first caller does the work.
    """
    # ponytail: per-process guard; use a DB advisory lock if run with >1 worker
    with _running_lock:
        if session_id in _running:
            return False
        _running.add(session_id)
    try:
        if not storage.get_session_report_data(session_id):
            _finalize(session_id, state, storage)
        if cache:
            cache.delete_session(session_id)
        return True
    except Exception:
        log.exception("Finalizing session %s failed", session_id)
        return False
    finally:
        with _running_lock:
            _running.discard(session_id)


def _finalize(session_id: str, state: dict, storage: BodhiStorage) -> None:
    messages = spoken_messages(state)
    transcript = "\n".join(f"{m['role']}: {m['content']}" for m in messages)
    company = state.get("target_company", "")
    role = state.get("target_role", "")
    scores = state.get("phase_scores") or {}

    report = generate_report(
        phase_memories=state.get("phase_memories") or {},
        answer_scores=state.get("answer_scores") or [],
        phase_scores=scores,
        proctoring_violations=storage.get_proctoring_violations(session_id),
        sentiment_data=storage.get_sentiment_data(session_id),
        session_info={
            "candidate_name": state.get("candidate_name", ""),
            "target_company": company,
            "target_role": role,
            "session_id": session_id,
        },
        transcript_text=transcript,
        custom_metrics=_custom_metrics(company, role, storage),
    )

    storage.end_session(
        session_id,
        overall_score=report["overall_score_pct"] if report["total_questions"] else None,
        summary=report["hiring_recommendation"],
        report_data=report,
    )
    # After the report: these are extras and must not cost the candidate theirs.
    try:
        storage.save_transcript_batch(
            session_id, messages, state.get("current_phase", "unknown")
        )
    except Exception:
        log.exception("Saving transcript for %s failed", session_id)
    # Off by default: this puts what one candidate said into context every other
    # candidate for that company receives.
    if len(messages) >= 6 and os.getenv("SHARE_INTERVIEW_KNOWLEDGE", "").lower() == "true":
        try:
            from src.rag import extract_and_contribute

            extract_and_contribute(company, role, transcript, storage)
        except Exception as e:
            log.warning("Knowledge contribution skipped: %s", e)


def _custom_metrics(company: str, role: str, storage: BodhiStorage) -> list[str]:
    for profile in storage.get_company_profiles(company):
        if profile.get("role", "").lower() in (role.lower(), "general"):
            if profile.get("custom_metrics"):
                return profile["custom_metrics"]
    return []
