from __future__ import annotations

import asyncio
import os
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import FRONTEND_DIST_DIR
from .database import init_db
from .routers import agents, channels, integrations, manager_bots, mcp, memories, missions, skills, system_tools, tasks, usage
from .services.orchestrator import orchestrator


class ConnectionManager:
    def __init__(self) -> None:
        self.channels: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, channel_id: str, ws: WebSocket) -> None:
        await ws.accept()
        self.channels[channel_id].add(ws)

    def disconnect(self, channel_id: str, ws: WebSocket) -> None:
        self.channels[channel_id].discard(ws)

    async def broadcast(self, channel_id: str, payload: dict[str, Any]) -> None:
        target_set = set(self.channels.get(channel_id, set()))
        if channel_id != "__all__":
            target_set.update(self.channels.get("__all__", set()))
        targets = list(target_set)
        dead: list[tuple[str, WebSocket]] = []
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append((channel_id, ws))
        for cid, ws in dead:
            self.channels[cid].discard(ws)
            self.channels["__all__"].discard(ws)


ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    orchestrator.recover_incomplete()
    orchestrator.set_broadcaster(ws_manager.broadcast)
    try:
        yield
    finally:
        system_tools.stop_all_preview_servers()


app = FastAPI(title="AI Company Hub API", version="0.1.0", lifespan=lifespan)

_default_origins = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
]
_extra_origins = [
    o.strip() for o in os.environ.get("ACH_ALLOWED_ORIGINS", "").split(",") if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/api/workbuddy")
def workbuddy_status():
    from .services.runners.workbuddy_runner import status
    return status()

app.include_router(channels.router)
app.include_router(agents.router)
app.include_router(tasks.router)
app.include_router(missions.router)
app.include_router(manager_bots.router)
app.include_router(memories.router)
app.include_router(skills.router)
app.include_router(usage.router)
app.include_router(integrations.router)
app.include_router(mcp.router)
app.include_router(system_tools.router)


@app.websocket("/ws/{channel_id}")
async def websocket_endpoint(ws: WebSocket, channel_id: str):
    await ws_manager.connect(channel_id, ws)
    try:
        while True:
            try:
                await asyncio.wait_for(ws.receive_text(), timeout=45.0)
            except asyncio.TimeoutError:
                await ws.send_json({"type": "ping"})
    except WebSocketDisconnect:
        ws_manager.disconnect(channel_id, ws)
    except Exception:
        ws_manager.disconnect(channel_id, ws)


FRONTEND_DIST = FRONTEND_DIST_DIR
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="frontend_assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa(full_path: str):
    if (
        full_path == "api"
        or full_path.startswith("api/")
        or full_path == "ws"
        or full_path.startswith("ws/")
        or full_path.startswith("preview-static/")
    ):
        raise HTTPException(404, "Not found")

    if FRONTEND_DIST.is_dir():
        dist_root = FRONTEND_DIST.resolve()
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if dist_root in candidate.parents and candidate.is_file():
                return FileResponse(str(candidate))
        index_html = FRONTEND_DIST / "index.html"
        if index_html.is_file():
            return FileResponse(str(index_html))

    raise HTTPException(404, "Frontend dist not built")
