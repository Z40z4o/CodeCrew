from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import (
    CheckpointResolveRequest,
    MissionCreateRequest,
    MissionDetailOut,
    MissionOut,
    MissionPivotRequest,
    MissionUpdateRequest,
)
from ..services.chief_of_staff_service import chief_of_staff

router = APIRouter(prefix="/api/missions", tags=["missions"])


@router.get("", response_model=list[MissionOut])
def list_missions(channel_id: str | None = None):
    return [MissionOut(**m) for m in chief_of_staff.list_missions(channel_id=channel_id)]


@router.post("", response_model=MissionDetailOut)
async def create_mission(body: MissionCreateRequest, sync: bool = False):
    try:
        detail = await chief_of_staff.create_mission(body, sync=sync)
        return MissionDetailOut(**detail)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.get("/{mission_id}", response_model=MissionDetailOut)
def get_mission(mission_id: str):
    detail = chief_of_staff.get_mission_detail(mission_id)
    if not detail:
        raise HTTPException(404, "Mission not found")
    return MissionDetailOut(**detail)


@router.patch("/{mission_id}", response_model=MissionDetailOut)
async def update_mission(mission_id: str, body: MissionUpdateRequest):
    try:
        detail = await chief_of_staff.update_mission_config(mission_id, body)
        return MissionDetailOut(**detail)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/{mission_id}/resume", response_model=MissionDetailOut)
async def resume_mission(mission_id: str, sync: bool = False):
    detail = chief_of_staff.get_mission_detail(mission_id)
    if not detail:
        raise HTTPException(404, "Mission not found")
    if chief_of_staff.is_mission_running(mission_id):
        raise HTTPException(409, "该托管任务正在运行中")
    if detail["status"] == "completed":
        raise HTTPException(409, "该托管目标已完成验收；如需追加需求请使用「中途改需求」")
    if any(c["status"] == "pending" and c["blocking"] and not c["task_id"] for c in detail["checkpoints"]):
        raise HTTPException(409, "存在待老板拍板的阻塞节点，请先在下方确认拍板后再继续")
    with db_session() as conn:
        conn.execute(
            """
            UPDATE missions
            SET status = 'running',
                last_error = '',
                max_cycles = CASE WHEN cycles_done >= max_cycles THEN cycles_done + 6 ELSE max_cycles END,
                updated_at = ?
            WHERE id = ?
            """,
            (utc_now(), mission_id),
        )
    if sync:
        await chief_of_staff._run_mission_loop(mission_id)
    else:
        chief_of_staff.start_mission_bg(mission_id)
    updated = chief_of_staff.get_mission_detail(mission_id)
    assert updated is not None
    return MissionDetailOut(**updated)


@router.post("/{mission_id}/pause", response_model=MissionDetailOut)
async def pause_mission(mission_id: str):
    try:
        detail = await chief_of_staff.pause_or_stop_mission(mission_id, mode="paused")
        return MissionDetailOut(**detail)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/{mission_id}/stop", response_model=MissionDetailOut)
async def stop_mission(mission_id: str):
    try:
        detail = await chief_of_staff.pause_or_stop_mission(mission_id, mode="stopped")
        return MissionDetailOut(**detail)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/{mission_id}/checkpoints/{checkpoint_id}/resolve", response_model=MissionDetailOut)
async def resolve_checkpoint(
    mission_id: str,
    checkpoint_id: str,
    body: CheckpointResolveRequest,
    sync: bool = False,
):
    try:
        detail = await chief_of_staff.resolve_checkpoint(mission_id, checkpoint_id, body, sync=sync)
        return MissionDetailOut(**detail)
    except ValueError as exc:
        msg = str(exc)
        if any(k in msg for k in ("已处理", "冲突", "合并", "已中止")):
            code = 409
        elif any(k in msg for k in ("无效", "不支持")):
            code = 400
        else:
            code = 404
        raise HTTPException(code, msg)


@router.post("/{mission_id}/pivot", response_model=MissionDetailOut)
async def pivot_mission(mission_id: str, body: MissionPivotRequest, sync: bool = False):
    try:
        detail = await chief_of_staff.apply_pivot(mission_id, body, sync=sync)
        return MissionDetailOut(**detail)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/{mission_id}/digest", response_model=MissionDetailOut)
async def refresh_mission_digest(mission_id: str):
    if not chief_of_staff.get_mission_detail(mission_id):
        raise HTTPException(404, "Mission not found")
    chief_of_staff.generate_digest(mission_id)
    await chief_of_staff._emit_mission(mission_id)
    detail = chief_of_staff.get_mission_detail(mission_id)
    assert detail is not None
    return MissionDetailOut(**detail)


@router.delete("/{mission_id}")
async def delete_mission(mission_id: str):
    detail = chief_of_staff.get_mission_detail(mission_id)
    if not detail:
        raise HTTPException(404, "Mission not found")
    if chief_of_staff.is_mission_running(mission_id):
        await chief_of_staff.pause_or_stop_mission(mission_id, mode="stopped")
    with db_session() as conn:
        conn.execute("UPDATE tasks SET mission_id = '' WHERE mission_id = ?", (mission_id,))
        conn.execute("DELETE FROM channel_agent_sessions WHERE scope = ?", (f"chief:{mission_id}",))
        conn.execute("DELETE FROM missions WHERE id = ?", (mission_id,))
    await chief_of_staff.emit_mission_deleted(detail["channel_id"], mission_id)
    return {"deleted": mission_id}
