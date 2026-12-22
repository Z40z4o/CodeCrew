from __future__ import annotations

from typing import Any

import httpx

from ..database import db_session


async def send_webhook_payload(provider: str, webhook_url: str, title: str, body: str) -> tuple[bool, str]:
    url = webhook_url.strip()
    if not url:
        return False, "Webhook URL 为空"

    if provider == "feishu":
        payload: dict[str, Any] = {
            "msg_type": "interactive",
            "card": {
                "header": {
                    "title": {"tag": "plain_text", "content": title[:100]},
                    "template": "blue",
                },
                "elements": [
                    {"tag": "markdown", "content": body[:3000]},
                ],
            },
        }
    elif provider == "discord":
        payload = {"content": f"**{title}**\n{body[:1800]}"}
    else:
        payload = {"text": f"*{title}*\n{body[:2800]}"}

    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.post(url, json=payload)
            return resp.status_code < 400, f"HTTP {resp.status_code}: {resp.text[:300]}"
    except Exception as exc:
        return False, str(exc)


async def notify_external_webhooks(
    event_type: str,
    title: str,
    body: str,
    channel_name: str = "",
) -> None:
    col_map = {
        "task_done": "notify_on_task_done",
        "approval": "notify_on_approval",
        "round_end": "notify_on_round_end",
    }
    flag_col = col_map.get(event_type)
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM integrations WHERE enabled = 1").fetchall()

    full_title = f"[{channel_name}] {title}" if channel_name else title
    for r in rows:
        if not r["webhook_url"]:
            continue
        if flag_col and not bool(r[flag_col]):
            continue
        await send_webhook_payload(r["provider"], r["webhook_url"], full_title, body)
