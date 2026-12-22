"""Document ingestion, upload, search, and context endpoints."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from src.api.concurrency import EMBED_TIMEOUT_SEC, run_blocking
from src.api.auth import can_edit_shared
from src.api.deps import get_cache, get_storage, require_auth
from src.api.limits import MAX_DOCUMENT_BYTES, MAX_QUERY_CHARS, enforce_max_bytes
from src.api.models import (
    ContextResponse,
    IngestRequest,
    IngestResponse,
    SearchResult,
    TopicsResponse,
    UploadResponse,
)
from src.cache import BodhiCache
from src.rag import extract_topics, extract_profile_data, ingest_document, retrieve_context
from src.storage import BodhiStorage

log = logging.getLogger("bodhi.api.documents")

# Every route here spends embedding/LLM credits or edits shared interview context.
router = APIRouter(
    prefix="/api/documents", tags=["documents"], dependencies=[Depends(require_auth)]
)


@router.post("/ingest", response_model=IngestResponse)
def ingest_text(
    body: IngestRequest,
    storage: BodhiStorage = Depends(get_storage),
):
    n = ingest_document(
        company=body.company,
        role=body.role,
        text=body.text,
        storage=storage,
        source_label=body.source_label,
    )
    return IngestResponse(chunks_ingested=n)


@router.post("/upload", response_model=UploadResponse)
async def upload_file(
    company: str = Form(...),
    role: str = Form("general"),
    file: UploadFile = File(...),
    storage: BodhiStorage = Depends(get_storage),
    cache: BodhiCache | None = Depends(get_cache),
    user_id: str = Depends(require_auth),
):
    """Upload a PDF, DOCX, or TXT file. Extracts text, ingests into RAG,
    and caches suggested interview topics in Redis."""
    import asyncio

    from src.document_parser import extract_text_from_file

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(400, "Empty file")
    enforce_max_bytes(file_bytes, MAX_DOCUMENT_BYTES, "Document")

    try:
        text = await asyncio.to_thread(
            extract_text_from_file, file_bytes, file.filename or "upload.txt"
        )
    except ValueError as e:
        raise HTTPException(400, str(e))

    if not text.strip():
        raise HTTPException(400, "No text could be extracted from the file")

    n = await asyncio.to_thread(
        ingest_document,
        company=company,
        role=role,
        text=text,
        storage=storage,
        source_label=file.filename or "upload",
    )

    topics: list[str] = []
    profile_data: dict | None = None
    try:
        # Also extract topics (backward compat)
        topics = await asyncio.to_thread(extract_topics, text, company, role)
        if topics and cache:
            existing = cache.get_topics(company, role) or []
            merged = list(dict.fromkeys(existing + topics))[:20]
            cache.set_topics(company, role, merged)

        # Extract structured profile data and upsert to database
        profile_data = await asyncio.to_thread(extract_profile_data, text, company, role)
        if profile_data and (profile_data.get("tech_stack") or profile_data.get("hiring_patterns") or profile_data.get("description")):
            taken = any(
                p["role"].lower() == role.lower() and p.get("experience_level") == "Mid-Level"
                and not can_edit_shared(p.get("contributed_by"), user_id)
                for p in storage.get_company_profiles(company)
            )
            # A document must not be a way to overwrite someone else's profile.
            if taken:
                return UploadResponse(
                    chunks_ingested=n, topics_extracted=topics, profile_extracted=profile_data
                )
            storage.upsert_company_profile(
                company_name=company,
                role=role,
                description=profile_data.get("description", ""),
                hiring_patterns=profile_data.get("hiring_patterns", ""),
                tech_stack=profile_data.get("tech_stack", ""),
                contributed_by=user_id,
            )
            storage.upsert_entity(
                company_name=company,
                description=profile_data.get("description", ""),
                hiring_patterns=profile_data.get("hiring_patterns", ""),
                tech_stack=profile_data.get("tech_stack", ""),
                contributed_by=user_id,
            )
    except Exception as e:
        log.warning("Topic/profile extraction failed: %s", e)

    return UploadResponse(
        chunks_ingested=n, 
        topics_extracted=topics,
        profile_extracted=profile_data
    )


@router.get("/search", response_model=list[SearchResult])
async def search_documents(
    company: str,
    role: str = "general",
    query: str = "",
    top_k: int = 5,
    storage: BodhiStorage = Depends(get_storage),
):
    import asyncio

    from src.embeddings import get_embedding

    if len(query) > MAX_QUERY_CHARS:
        raise HTTPException(400, f"Query too long (max {MAX_QUERY_CHARS} characters)")
    top_k = max(1, min(top_k, 50))
    if not query:
        query = f"{company} {role} interview preparation"
    emb = await run_blocking(get_embedding, query, timeout=EMBED_TIMEOUT_SEC, label="Embedding")
    results = await asyncio.to_thread(
        storage.search_similar_chunks, company, role, emb, top_k=top_k
    )
    return [SearchResult(**r) for r in results]


@router.get("/context", response_model=ContextResponse)
def get_context(
    company: str,
    role: str = "general",
    storage: BodhiStorage = Depends(get_storage),
    cache: BodhiCache | None = Depends(get_cache),
):
    if cache:
        cached = cache.get_rag_context(company, role)
        if cached:
            return ContextResponse(company=company, role=role, context=cached)

    ctx = retrieve_context(company, role, storage)
    if cache and ctx:
        cache.set_rag_context(company, role, ctx)
    return ContextResponse(company=company, role=role, context=ctx)


@router.get("/topics", response_model=TopicsResponse)
def get_topics(
    company: str,
    role: str = "general",
    cache: BodhiCache | None = Depends(get_cache),
):
    topics: list[str] = []
    if cache:
        topics = cache.get_topics(company, role) or []
    return TopicsResponse(company=company, role=role, topics=topics)
