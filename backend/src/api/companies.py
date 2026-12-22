"""Company profiles CRUD endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from src.api.auth import can_edit_shared
from src.api.deps import get_storage, require_auth
from src.api.models import CompanyProfileCreate, CompanyProfileResponse
from src.storage import BodhiStorage

router = APIRouter(prefix="/api/companies", tags=["companies"])


@router.post("", response_model=CompanyProfileResponse, status_code=201)
def create_or_update_company(
    body: CompanyProfileCreate,
    storage: BodhiStorage = Depends(get_storage),
    user_id: str = Depends(require_auth),
):
    def find():
        return next(
            (
                p for p in storage.get_company_profiles(body.company_name)
                if p["role"].lower() == body.role.lower()
                and p.get("experience_level") == body.experience_level
            ),
            None,
        )

    existing = find()
    if existing and not can_edit_shared(existing.get("contributed_by"), user_id):
        raise HTTPException(409, "This profile already exists and was added by someone else")
    storage.upsert_company_profile(
        company_name=body.company_name,
        role=body.role,
        experience_level=body.experience_level,
        description=body.description,
        hiring_patterns=body.hiring_patterns,
        tech_stack=body.tech_stack,
        custom_metrics=body.custom_metrics,
        contributed_by=(existing or {}).get("contributed_by") or user_id,
    )
    match = find()
    if not match:
        raise HTTPException(500, "Profile created but could not be retrieved")
    return match


@router.get("", response_model=list[CompanyProfileResponse])
def list_companies(storage: BodhiStorage = Depends(get_storage)):
    return storage.list_company_profiles()


@router.get("/{company_name}", response_model=list[CompanyProfileResponse])
def get_company(
    company_name: str,
    storage: BodhiStorage = Depends(get_storage),
):
    profiles = storage.get_company_profiles(company_name)
    if not profiles:
        raise HTTPException(404, f"No profiles found for '{company_name}'")
    return profiles


@router.delete("/{company_name}/{role}/{experience_level}", status_code=204)
def delete_company_profile(
    company_name: str,
    role: str,
    experience_level: str,
    storage: BodhiStorage = Depends(get_storage),
    user_id: str = Depends(require_auth),
):
    for p in storage.get_company_profiles(company_name):
        if p["role"].lower() == role.lower() and p.get("experience_level") == experience_level:
            if not can_edit_shared(p.get("contributed_by"), user_id):
                raise HTTPException(403, "Only the person who added this profile can delete it")
    deleted = storage.delete_company_profile(company_name, role, experience_level)
    if not deleted:
        raise HTTPException(404, f"Profile '{company_name}/{role}/{experience_level}' not found")
