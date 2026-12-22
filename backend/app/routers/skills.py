from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..models import PluginOut, SkillOut
from ..services.skill_registry import skill_registry

router = APIRouter(prefix="/api/skills", tags=["skills"])


@router.get("", response_model=list[SkillOut])
def get_skills():
    return skill_registry.list_skills()


@router.get("/plugins", response_model=list[PluginOut])
def get_plugins():
    return skill_registry.list_plugins()


@router.post("/rescan")
def rescan_skills(workspace_path: str = ""):
    skill_registry.scan(extra_workspace=workspace_path or None)
    return {
        "skills_count": len(skill_registry.list_skills()),
        "plugins_count": len(skill_registry.list_plugins()),
    }


@router.get("/{skill_id:path}")
def read_skill(skill_id: str):
    content = skill_registry.get_skill_content(skill_id)
    if content is None:
        raise HTTPException(404, "Skill not found")
    return {"id": skill_id, "content": content}
