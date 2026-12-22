"""Build the initial state for an interview session.

Everything here is blocking (DB, Redis, LLM). Call prepare_session() from a
worker thread, never directly on the event loop.
"""

from __future__ import annotations

import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from fastapi import HTTPException
from langchain_core.messages import HumanMessage

from src.api.auth import owns
from src.api.models import InterviewStartRequest
from src.cache import BodhiCache
from src.services.llm import _extract_text, create_llm, invoke_live, parse_json_object
from src.storage import BodhiStorage

log = logging.getLogger("bodhi.setup")

DEMO_COMPANY = "GrowthX"
DEMO_ROLE = "Software Engineer"
OPENING_MESSAGE = "Hello, I'm ready for my interview."


def _resolve_owned_profile_id(
    storage: BodhiStorage, body_user_id: str | None, user_id: str
) -> str | None:
    """Resolve the candidate profile id for this request, enforcing ownership.

    If the client supplies a profile id (body.user_id), verify it belongs to the
    authenticated user before using it — otherwise a user could run an interview
    against someone else's resume. When no id is supplied, derive it from the
    caller's Clerk identity.
    """
    if body_user_id:
        profile = storage.get_user_profile(body_user_id)
        if not profile:
            raise HTTPException(404, "Profile not found")
        if not owns(profile.get("clerk_user_id"), user_id):
            raise HTTPException(404, "Profile not found")
        return body_user_id
    return storage.get_user_profile_id_by_clerk_user_id(user_id)


def _load_entity_context(company: str, role: str, cache, storage) -> str:
    """Load company context + role profile, merging RAG and role data."""
    ctx_parts: list[str] = []

    # --- Role profile (independent of company) ---
    if storage and role:
        try:
            role_profile = storage.get_role(role)
            if role_profile:
                if role_profile.get("focus_areas"):
                    ctx_parts.append(f"Role focus areas: {role_profile['focus_areas']}")
                if role_profile.get("typical_topics"):
                    ctx_parts.append(f"Typical interview topics: {role_profile['typical_topics']}")
                if role_profile.get("description"):
                    ctx_parts.append(f"Role description: {role_profile['description']}")
        except Exception:
            log.warning("Interview context lookup failed", exc_info=True)

    # --- Company / RAG context ---
    if company:
        rag_ctx = ""
        if cache:
            cached = cache.get_rag_context(company, role)
            if cached:
                rag_ctx = cached

        if not rag_ctx and storage:
            try:
                from src.rag import retrieve_context
                rag_ctx = retrieve_context(company, role, storage) or ""
                if rag_ctx and cache:
                    cache.set_rag_context(company, role, rag_ctx)
            except Exception:
                log.warning("Interview context lookup failed", exc_info=True)

        if not rag_ctx and storage:
            entity = storage.get_entity(company)
            if entity:
                rag_ctx = (
                    f"{entity.get('description', '')} "
                    f"Hiring: {entity.get('hiring_patterns', '')} "
                    f"Tech: {entity.get('tech_stack', '')}"
                ).strip()
                if rag_ctx and cache:
                    cache.set_rag_context(company, role, rag_ctx)

        if rag_ctx:
            ctx_parts.append(rag_ctx)

    return "\n".join(ctx_parts)


def _load_candidate_context(
    mode: str,
    user_id: str | None,
    jd_text: str | None,
    storage,
    llm,
) -> tuple[dict, str, dict]:
    """Return (candidate_profile, jd_context, gap_map) for resume-based modes.

    For standard mode returns empty defaults. Raises HTTPException on missing inputs.
    """
    if mode == "standard":
        return {}, "", {}

    if not user_id:
        raise HTTPException(400, f"user_id is required for mode '{mode}'")

    row = storage.get_user_profile(user_id)
    if not row:
        raise HTTPException(404, f"No profile found for user_id '{user_id}'")

    profile = row["professional_summary"]

    if mode == "option_a":
        return profile, "", {}

    # option_b — needs JD
    if not jd_text or not jd_text.strip():
        raise HTTPException(400, "jd_text is required for mode 'option_b'")

    gap_map: dict = {}
    if llm:
        try:
            from src.resume_parser import build_gap_map
            gap_map = build_gap_map(profile, jd_text, llm)
        except Exception:
            log.warning("Gap analysis failed; continuing without it", exc_info=True)

    return profile, jd_text, gap_map


def _load_suggested_topics(company: str, role: str, cache) -> str:
    if not cache:
        return ""
    topics = cache.get_topics(company, role)
    if not topics:
        return ""
    return "\n".join(f"  - {t}" for t in topics)


def _seniority_to_difficulty(candidate_profile: dict, explicit_level: str = "") -> int:
    """Derive an initial interview difficulty from explicit level or parsed resume profile."""
    level = (explicit_level or "").lower()
    if "fresher" in level or "intern" in level or "junior" in level:
        return 2
    if "senior" in level or "2+" in level:
        return 4
    if "mid" in level or "1-2" in level:
        return 3

    seniority = (candidate_profile.get("seniority_level") or "").lower()
    years = candidate_profile.get("years_of_experience") or 0
    try:
        years = float(years)
    except (TypeError, ValueError):
        years = 0

    level_map = {
        "intern": 2, "junior": 2,
        "mid": 3,
        "senior": 4,
        "staff": 5, "principal": 5, "executive": 5,
    }
    if seniority in level_map:
        return level_map[seniority]
    if years < 2: return 2
    if years < 7: return 3
    if years < 10: return 4
    return 5


_CURRICULUM_PROMPT = """\
You are an expert technical interviewer preparing a custom interview curriculum.
Generate exactly 2 targeted questions for each of the following 2 phases for a {role} at {company}.
The candidate's experience level is: {experience_level}. This is a HARD constraint, not a hint:
- intern / fresher / junior: fundamentals and understanding only. Do NOT ask deep optimization,
  production-scale, failure-mode, or architecture-design questions — even if the JD lists advanced
  tooling. Ask what things are and why they're used, not how to tune them at scale.
- mid: hands-on usage, real trade-offs, everyday debugging.
- senior / staff / lead: system design, scale, optimization, and architectural judgement.
Use the provided company profile and job description to make the questions specific and realistic,
but never exceed the difficulty appropriate for the stated experience level.

COMPANY PROFILE:
{profile_text}

{jd_block}

OUTPUT FORMAT:
Return a valid JSON object with EXACTLY two keys: "technical" and "dsa".
"technical": 2 domain-relevant technical questions (e.g. language internals, framework concepts, system design).
"dsa": 2 data structures & algorithms questions (e.g. array/tree/graph problems with clear input/output).
Each key must contain a list of exactly 2 question strings.
DO NOT include any markdown blocks (like ```json), just raw JSON.
"""

def generate_interview_curriculum(
    company: str,
    role: str,
    experience_level: str,
    storage: BodhiStorage,
    jd_text: str = "",
) -> dict:
    """Generate 2 technical + 2 DSA questions. Returns empty lists on failure."""
    parts: list[str] = []
    try:
        sources = [("Company", storage.get_entity(company) or {})]
        sources += [
            ("Role", p) for p in storage.get_company_profiles(company)
            if p.get("role", "").lower() == role.lower()
        ][:1]
        for label, row in sources:
            for key in ("description", "tech_stack", "hiring_patterns"):
                if row.get(key):
                    parts.append(f"{label} {key.replace('_', ' ')}: {row[key]}")
    except Exception:
        log.warning("Company profile lookup failed", exc_info=True)

    prompt = _CURRICULUM_PROMPT.format(
        role=role,
        company=company,
        experience_level=experience_level,
        profile_text="\n".join(parts)
        or "No specific company data available. Generate standard questions.",
        jd_block=(
            f"JOB DESCRIPTION (provided by candidate):\n{jd_text[:8000]}"
            if jd_text.strip() else ""
        ),
    )
    try:
        reply = invoke_live(create_llm(), [HumanMessage(content=prompt)])
        data = parse_json_object(_extract_text(reply.content))
        return {
            phase: [str(q) for q in (data.get(phase) or [])][:2]
            for phase in ("technical", "dsa")
        }
    except Exception:
        # The interviewer improvises questions when the queue is empty.
        log.warning("Curriculum generation failed", exc_info=True)
        return {"technical": [], "dsa": []}


def _jd_questions(jd_text: str, level: str, profile: dict, gap_map: dict, storage) -> list[str]:
    """Questions on the technologies a job description names. Empty on failure."""
    try:
        from src.rag import extract_jd_topics, get_topic_questions, tier_for_topic

        # Three topics at two questions each is already more than the round asks.
        topics = extract_jd_topics(jd_text)[:3]

        def ask(topic: str) -> list[str]:
            tier = tier_for_topic(
                topic, gap_map, experience_level=level, candidate_profile=profile
            )
            return get_topic_questions(topic, storage, tier=tier, limit=2)

        with ThreadPoolExecutor(max_workers=3) as pool:
            return [q for questions in pool.map(ask, topics) for q in questions]
    except Exception:
        log.warning("Job description questions failed", exc_info=True)
        return []


def prepare_session(
    body: InterviewStartRequest,
    user_id: str,
    storage: BodhiStorage,
    cache: BodhiCache,
    llm,
) -> dict:
    """Create the session row and return the initial graph state (no messages)."""
    demo_phase = body.demo_phase
    if demo_phase:
        body = body.model_copy(
            update={"company": DEMO_COMPANY, "role": DEMO_ROLE, "mode": "standard"}
        )
    mode = {"mode_a": "option_a", "mode_b": "option_b"}.get(body.mode, body.mode)
    session_id = (f"demo-{demo_phase}-" if demo_phase else "") + uuid.uuid4().hex[:12]

    profile_id = _resolve_owned_profile_id(storage, body.user_id, user_id)
    level = body.experience_level

    # Resume interviews draw questions from the resume; only the technical and
    # coding rounds use a pre-generated queue.
    wants_curriculum = mode != "option_a" and demo_phase in (None, "technical", "dsa")

    with ThreadPoolExecutor(max_workers=2) as pool:
        curriculum_job = (
            pool.submit(
                generate_interview_curriculum,
                body.company, body.role, level, storage, body.jd_text,
            )
            if wants_curriculum else None
        )
        entity_job = pool.submit(
            _load_entity_context, body.company, body.role, cache, storage
        )
        profile, jd_context, gap_map = _load_candidate_context(
            mode, profile_id, body.jd_text, storage, llm
        )
        entity_context = entity_job.result()
        curriculum = curriculum_job.result() if curriculum_job else {}

    if body.jd_text.strip() and wants_curriculum and not demo_phase:
        curriculum["technical"] = (
            _jd_questions(body.jd_text, level, profile, gap_map, storage)
            + curriculum.get("technical", [])
        )[:6]

    target_question = ""
    if demo_phase:
        questions = curriculum.get(demo_phase, [])
        target_question = questions[0] if questions else ""
        curriculum = {demo_phase: questions[1:]}

    try:
        storage.create_session(
            session_id, body.candidate_name, body.company, body.role,
            clerk_user_id=user_id, user_profile_id=profile_id,
        )
    except Exception as e:
        # Ownership checks, violations and the report all hang off this row, so
        # carrying on would run an interview that can never produce a report.
        log.exception("Could not create session row")
        raise HTTPException(503, "Could not start the interview. Please try again.") from e

    return {
        "session_id": session_id,
        "candidate_name": body.candidate_name,
        "target_company": body.company,
        "target_role": body.role,
        "current_phase": demo_phase or "intro",
        "difficulty_level": _seniority_to_difficulty(profile, explicit_level=level),
        "phase_scores": {},
        "answer_scores": [],
        "phase_memories": {},
        "phase_question_count": 0,
        "phase_start_index": 0,
        "phase_start_time": datetime.now(timezone.utc).isoformat(),
        "entity_context": entity_context,
        "suggested_topics": _load_suggested_topics(body.company, body.role, cache),
        "should_end": False,
        "interviewer_persona": body.interviewer_persona,
        "queued_questions": curriculum,
        "target_question": target_question,
        "interview_mode": mode,
        "candidate_profile": profile,
        "jd_context": jd_context,
        "gap_map": gap_map,
        "demo_mode": bool(demo_phase),
        "demo_phase": demo_phase or "",
        "quick_demo": body.quick_demo and not demo_phase,
        "clerk_user_id": user_id,
    }
