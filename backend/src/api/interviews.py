"""Interview session lifecycle: prepare, inspect, end, and fetch the report."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from src.api.auth import owns
from src.api.deps import get_cache, get_graph, get_llm, get_storage, require_auth
from src.api.models import (
    InterviewPrepareResponse,
    InterviewStartRequest,
    SessionEndResponse,
    SessionStateResponse,
)
from src.cache import BodhiCache
from src.services.finalize import finalize_later
from src.services.interview_setup import prepare_session
from src.services.report_pdf import generate_pdf_report
from src.storage import BodhiStorage

# Most handlers are sync on purpose: they block on Postgres, Redis and the LLM, and
# FastAPI runs sync handlers in a thread pool. As `async def` they would stall
# every live interview's audio on this worker.
router = APIRouter(prefix="/api/interviews", tags=["interviews"])
log = logging.getLogger("bodhi.api.interviews")


def assert_session_owner(storage: BodhiStorage, session_id: str, user_id: str) -> None:
    """Raise 404 unless `user_id` owns the session (404 so existence isn't revealed)."""
    info = storage.get_session_info(session_id)
    if not info or not owns(info.get("clerk_user_id"), user_id):
        raise HTTPException(404, f"Session '{session_id}' not found")


@router.post("/prepare", response_model=InterviewPrepareResponse, status_code=201)
def prepare_interview(
    body: InterviewStartRequest,
    user_id: str = Depends(require_auth),
    storage: BodhiStorage = Depends(get_storage),
    cache: BodhiCache = Depends(get_cache),
    llm=Depends(get_llm),
):
    """Load context, generate questions and create the session. The live socket
    picks the prepared state up by session id."""
    state = prepare_session(body, user_id, storage, cache, llm)
    try:
        cache.save_initial_state(state["session_id"], state)
    except Exception as e:
        log.exception("Could not store the prepared session")
        raise HTTPException(503, "Could not start the interview. Please try again.") from e
    return InterviewPrepareResponse(session_id=state["session_id"])


@router.get("/{session_id}", response_model=SessionStateResponse)
def get_session(
    session_id: str,
    user_id: str = Depends(require_auth),
    graph=Depends(get_graph),
    storage: BodhiStorage = Depends(get_storage),
):
    assert_session_owner(storage, session_id, user_id)
    graph_config = {"configurable": {"thread_id": session_id}}
    state = graph.get_state(graph_config)
    if not state.values:
        raise HTTPException(404, f"Session '{session_id}' not found")

    vals = state.values
    return SessionStateResponse(
        session_id=vals.get("session_id", session_id),
        phase=vals.get("current_phase", "unknown"),
        difficulty_level=vals.get("difficulty_level", 3),
        phase_scores=vals.get("phase_scores", {}),
        company=vals.get("target_company", ""),
        role=vals.get("target_role", ""),
    )


@router.post("/{session_id}/end", response_model=SessionEndResponse)
async def end_interview(
    session_id: str,
    user_id: str = Depends(require_auth),
    graph=Depends(get_graph),
    storage: BodhiStorage = Depends(get_storage),
    cache: BodhiCache = Depends(get_cache),
):
    await asyncio.to_thread(assert_session_owner, storage, session_id, user_id)
    config = {"configurable": {"thread_id": session_id}}
    state = (await asyncio.to_thread(graph.get_state, config)).values
    if state:
        finalize_later(session_id, state, storage, cache, graph)
    elif not await asyncio.to_thread(storage.get_session_report_data, session_id):
        # Neither running nor finished, e.g. the server restarted mid-interview.
        raise HTTPException(404, f"Session '{session_id}' is no longer running")
    return SessionEndResponse(session_id=session_id, summary="Report generation in progress...")


@router.get("/{session_id}/report")
def get_interview_report(
    session_id: str,
    user_id: str = Depends(require_auth),
    storage: BodhiStorage = Depends(get_storage),
):
    """The finished report. 404 until it has been generated."""
    assert_session_owner(storage, session_id, user_id)
    report = storage.get_session_report_data(session_id)
    if not report:
        raise HTTPException(404, f"Report not found for session '{session_id}'")
    return report


@router.get("/{session_id}/report/pdf")
def download_interview_report_pdf(
    session_id: str,
    user_id: str = Depends(require_auth),
    storage: BodhiStorage = Depends(get_storage),
):
    report = get_interview_report(session_id, user_id, storage)
    return Response(
        generate_pdf_report(report),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename=interview_report_{session_id}.pdf"
        },
    )
