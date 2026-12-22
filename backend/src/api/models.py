"""Pydantic request/response schemas for the Bodhi API."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from src.api.limits import MAX_EDITOR_CHARS, MAX_JD_CHARS


# ── Roles ─────────────────────────────────────────────────────────

class RoleCreate(BaseModel):
    role_name: str
    description: str = ""
    focus_areas: str = ""
    typical_topics: str = ""


class RoleUpdate(BaseModel):
    description: str | None = None
    focus_areas: str | None = None
    typical_topics: str | None = None


class RoleResponse(BaseModel):
    id: int
    role_name: str
    description: str
    focus_areas: str
    typical_topics: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ── Companies ─────────────────────────────────────────────────────

class CompanyProfileCreate(BaseModel):
    company_name: str
    role: str = "general"
    experience_level: str = "Mid-Level"
    description: str = ""
    hiring_patterns: str = ""
    tech_stack: str = ""
    custom_metrics: list[str] = []  # e.g. ["GCP Mastery", "System Design Scalability"]


class CompanyProfileResponse(BaseModel):
    id: int
    company_name: str
    role: str
    experience_level: str
    description: str | None
    hiring_patterns: str | None
    tech_stack: str | None
    custom_metrics: list | None = []
    contributed_by: str | None
    updated_at: datetime

    model_config = {"from_attributes": True}


# ── Documents / RAG ───────────────────────────────────────────────

class IngestRequest(BaseModel):
    company: str
    role: str = "general"
    text: str
    source_label: str = ""


class IngestResponse(BaseModel):
    chunks_ingested: int


class UploadResponse(BaseModel):
    chunks_ingested: int
    topics_extracted: list[str] = []
    profile_extracted: dict | None = None


class SearchRequest(BaseModel):
    company: str
    role: str = "general"
    query: str
    top_k: int = 5


class SearchResult(BaseModel):
    chunk_text: str
    similarity: float


class ContextResponse(BaseModel):
    company: str
    role: str
    context: str


class TopicsResponse(BaseModel):
    company: str
    role: str
    topics: list[str]


# ── Interviews ────────────────────────────────────────────────────

class InterviewStartRequest(BaseModel):
    candidate_name: str = Field("Candidate", max_length=120)
    company: str = Field("General", max_length=120)
    role: str = Field("Software Engineer", max_length=120)
    experience_level: str = Field("Mid-Level", max_length=40)
    jd_text: str = Field("", max_length=MAX_JD_CHARS)
    mode: Literal["standard", "option_a", "option_b", "mode_a", "mode_b"] = "standard"
    user_id: str | None = None   # required for option_a and option_b
    interviewer_persona: Literal["bodhi", "riya"] = "bodhi"
    # Practise one phase only; company, role and mode are then ignored.
    demo_phase: Literal["intro", "technical", "behavioral", "dsa", "project"] | None = None
    # Every phase, one question and at most one follow-up each.
    quick_demo: bool = False


class InterviewStartResponse(BaseModel):
    session_id: str
    greeting_text: str
    greeting_audio_b64: str = ""


class InterviewPrepareResponse(BaseModel):
    session_id: str


class MessageRequest(BaseModel):
    text: str = Field(max_length=MAX_EDITOR_CHARS)


class MessageResponse(BaseModel):
    transcript: str = ""
    reply_text: str
    reply_audio_b64: str = ""
    phase: str
    should_end: bool = False


class SessionStateResponse(BaseModel):
    session_id: str
    phase: str
    difficulty_level: int
    phase_scores: dict
    company: str
    role: str


class SessionEndResponse(BaseModel):
    session_id: str
    summary: str
    overall_score: float | None = None


# ── Audio utilities ───────────────────────────────────────────────

class STTResponse(BaseModel):
    transcript: str


class TTSRequest(BaseModel):
    text: str = Field(max_length=2_500)
    target_language_code: str = "hi-IN"
    speaker: str = "shubh"


class TTSResponse(BaseModel):
    audio_b64: str
