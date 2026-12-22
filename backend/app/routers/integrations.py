from __future__ import annotations

import json
import os
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import IntegrationCreate, IntegrationOut, IntegrationUpdate
from ..services.integration_service import send_webhook_payload
from ..services.orchestrator import orchestrator

router = APIRouter(prefix="/api/integrations", tags=["integrations"])


def _row_to_integration(row) -> IntegrationOut:
    return IntegrationOut(
        id=row["id"],
        provider=row["provider"],
        name=row["name"],
        webhook_url=row["webhook_url"],
        enabled=bool(row["enabled"]),
        notify_on_task_done=bool(row["notify_on_task_done"]),
        notify_on_approval=bool(row["notify_on_approval"]),
        notify_on_round_end=bool(row["notify_on_round_end"]),
        default_channel_id=row["default_channel_id"],
        updated_at=row["updated_at"],
    )


@router.get("", response_model=list[IntegrationOut])
def list_integrations():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM integrations ORDER BY updated_at DESC").fetchall()
    return [_row_to_integration(r) for r in rows]


@router.post("", response_model=IntegrationOut)
def create_integration(body: IntegrationCreate):
    int_id = f"im-{uuid.uuid4().hex[:6]}"
    now = utc_now()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO integrations (
                id, provider, name, webhook_url, enabled,
                notify_on_task_done, notify_on_approval, notify_on_round_end,
                default_channel_id, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                int_id,
                body.provider,
                body.name,
                body.webhook_url.strip(),
                int(body.enabled),
                int(body.notify_on_task_done),
                int(body.notify_on_approval),
                int(body.notify_on_round_end),
                body.default_channel_id,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM integrations WHERE id = ?", (int_id,)).fetchone()
    return _row_to_integration(row)


@router.patch("/{integration_id}", response_model=IntegrationOut)
def update_integration(integration_id: str, body: IntegrationUpdate):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM integrations WHERE id = ?", (integration_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Integration not found")
        updates = body.model_dump(exclude_none=True)
        for bcol in ("enabled", "notify_on_task_done", "notify_on_approval", "notify_on_round_end"):
            if bcol in updates:
                updates[bcol] = int(updates[bcol])
        updates["updated_at"] = utc_now()
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        conn.execute(
            f"UPDATE integrations SET {set_clause} WHERE id = ?",
            (*updates.values(), integration_id),
        )
        updated = conn.execute("SELECT * FROM integrations WHERE id = ?", (integration_id,)).fetchone()
    return _row_to_integration(updated)


@router.delete("/{integration_id}")
def delete_integration(integration_id: str):
    with db_session() as conn:
        res = conn.execute("DELETE FROM integrations WHERE id = ?", (integration_id,))
        if res.rowcount == 0:
            raise HTTPException(404, "Integration not found")
    return {"deleted": integration_id}


@router.post("/{integration_id}/test")
async def test_integration(integration_id: str):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM integrations WHERE id = ?", (integration_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Integration not found")
    ok, detail = await send_webhook_payload(
        row["provider"],
        row["webhook_url"],
        "AI Company Hub 连通性测试",
        "来自本地 AI 公司协作工作台的测试卡片消息。",
    )
    return {"ok": ok, "detail": detail}


@router.post("/feishu/webhook")
async def feishu_inbound_webhook(payload: dict[str, Any]):
    """Supports Feishu Event Subscription URL verification & incoming message forwarding."""
    expected_token = os.environ.get("ACH_FEISHU_VERIFICATION_TOKEN", "").strip()
    if expected_token:
        header = payload.get("header") if isinstance(payload.get("header"), dict) else {}
        token = str(payload.get("token") or header.get("token") or "").strip()
        if token != expected_token:
            raise HTTPException(403, "Invalid Feishu verification token")

    if "challenge" in payload:
        return {"challenge": payload["challenge"]}

    event = payload.get("event") or {}
    msg = event.get("message") or {}
    raw_content = msg.get("content") or ""
    text = raw_content
    try:
        parsed = json.loads(raw_content)
        if isinstance(parsed, dict) and "text" in parsed:
            text = parsed["text"]
    except Exception:
        pass

    text = str(text).strip()
    if not text:
        return {"ok": True, "ignored": True}

    with db_session() as conn:
        cfg = conn.execute(
            "SELECT default_channel_id FROM integrations WHERE provider='feishu' AND enabled=1 LIMIT 1"
        ).fetchone()
        ch_id = cfg["default_channel_id"] if cfg else "proj-demo"

    await orchestrator.handle_user_message(channel_id=ch_id, content=f"[飞书消息] {text}")
    return {"ok": True, "channel_id": ch_id}
