from __future__ import annotations

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .. import config as app_config
from ..database import db_session, utc_now
from ..services.orchestrator import enrich_message_row

router = APIRouter(tags=["system_tools"])

_IMAGE_EXTS = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
}
_MEDIA_EXTS = {
    **_IMAGE_EXTS,
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".pdf": "application/pdf",
}

# Managed per-channel local preview dev servers: channel_id -> {"proc": Popen, "port": int, "url": str, "cwd": str}
_PREVIEW_SERVERS: dict[str, dict[str, Any]] = {}
_PREVIEW_LOCK = threading.Lock()
_PREVIEW_CHANNEL_LOCKS: dict[str, threading.Lock] = {}


def _get_preview_channel_lock(channel_id: str) -> threading.Lock:
    with _PREVIEW_LOCK:
        lk = _PREVIEW_CHANNEL_LOCKS.get(channel_id)
        if lk is None:
            lk = threading.Lock()
            _PREVIEW_CHANNEL_LOCKS[channel_id] = lk
        return lk


def _authorized_roots() -> list[Path]:
    roots: list[Path] = [
        app_config.DATA_DIR,
        app_config.DEFAULT_PROJECTS_ROOT,
        app_config.DEFAULT_DRIVE_SYNC_ROOT,
    ]
    with db_session() as conn:
        rows = conn.execute(
            "SELECT workspace_path, drive_sync_path FROM channels WHERE type = 'group'"
        ).fetchall()
    for r in rows:
        for col in ("workspace_path", "drive_sync_path"):
            v = (r[col] or "").strip()
            if v:
                roots.append(Path(v))
    out: list[Path] = []
    seen: set[str] = set()
    for rt in roots:
        try:
            res = rt.resolve()
            key = str(res).lower()
            if key not in seen:
                seen.add(key)
                out.append(res)
        except Exception:
            pass
    return out


def _normalize_local_path(raw_path: str, channel_id: str = "") -> Path:
    text = (raw_path or "").strip()
    if not text:
        raise HTTPException(400, "缺少文件路径")
    # Strip markdown line-anchor suffixes like #L10-L20
    text = re.sub(r"#L\d+(?:-L?\d+)?$", "", text).strip()
    if text.lower().startswith("file://"):
        parsed = urllib.parse.urlparse(text, allow_fragments=False)
        decoded = urllib.parse.unquote(parsed.path or "")
        netloc = urllib.parse.unquote(parsed.netloc or "")
        if sys.platform == "win32":
            if re.match(r"^[a-zA-Z]:$", netloc):
                decoded = f"{netloc}{decoded}"
            elif re.match(r"^/[a-zA-Z]:", decoded):
                decoded = decoded[1:]
        text = decoded
    else:
        text = urllib.parse.unquote(text)

    candidate = Path(text)
    if not candidate.is_absolute() and channel_id:
        with db_session() as conn:
            ch = conn.execute(
                "SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)
            ).fetchone()
        if ch and ch["workspace_path"]:
            candidate = Path(ch["workspace_path"]) / candidate

    try:
        resolved = candidate.resolve()
    except Exception:
        raise HTTPException(400, "文件路径无效")

    roots = _authorized_roots()
    allowed = any(resolved == rt or rt in resolved.parents for rt in roots)
    if not allowed:
        raise HTTPException(403, "仅允许访问项目工作区、同步盘或应用数据目录内的文件")
    return resolved


@router.get("/api/system/local-file")
def get_local_file(path: str, channel_id: str = "", raw: bool = False):
    resolved = _normalize_local_path(path, channel_id=channel_id)
    if not resolved.is_file():
        raise HTTPException(404, f"文件不存在: {resolved.name}")
    ext = resolved.suffix.lower()
    if raw or ext in _MEDIA_EXTS:
        media = _MEDIA_EXTS.get(ext) or mimetypes.guess_type(str(resolved))[0] or "application/octet-stream"
        return FileResponse(str(resolved), media_type=media)

    size = resolved.stat().st_size
    if size > 2 * 1024 * 1024:
        content = resolved.read_bytes()[:120000].decode("utf-8", errors="replace") + "\n\n...(文件超过 2MB，仅预览前 120KB)..."
    else:
        content = resolved.read_text(encoding="utf-8", errors="replace")
        if len(content) > 120000:
            content = content[:120000] + "\n\n...(内容较长，已截断前 120KB)..."
    return {
        "path": str(resolved),
        "name": resolved.name,
        "ext": ext,
        "is_image": ext in _IMAGE_EXTS,
        "size": size,
        "content": content,
    }


class RevealFileRequest(BaseModel):
    path: str
    channel_id: str = ""


@router.post("/api/system/reveal-file")
def reveal_local_file(body: RevealFileRequest):
    resolved = _normalize_local_path(body.path, channel_id=body.channel_id)
    if not resolved.exists():
        raise HTTPException(404, "路径不存在")
    try:
        if sys.platform == "win32":
            if resolved.is_file():
                subprocess.Popen(["explorer.exe", f"/select,{resolved}"])
            else:
                os.startfile(str(resolved))
        elif sys.platform == "darwin":
            if resolved.is_file():
                subprocess.Popen(["open", "-R", str(resolved)])
            else:
                subprocess.Popen(["open", str(resolved)])
        else:
            subprocess.Popen(["xdg-open", str(resolved.parent if resolved.is_file() else resolved)])
    except Exception as exc:
        raise HTTPException(500, f"无法打开资源管理器: {exc}")
    return {"revealed": str(resolved)}


class PickFolderRequest(BaseModel):
    initial_dir: str = ""


@router.post("/api/system/pick-folder")
def pick_folder(body: PickFolderRequest | None = None):
    initial = (body.initial_dir if body else "").strip()
    if not initial or not Path(initial).is_dir():
        initial = str(app_config.DEFAULT_PROJECTS_ROOT)

    # 1. Prefer active pywebview desktop window native folder dialog
    try:
        import webview  # type: ignore

        wins = getattr(webview, "windows", None) or []
        if wins:
            res = wins[0].create_file_dialog(webview.FOLDER_DIALOG, directory=initial)
            if res and len(res) > 0:
                return {"picked": str(res[0])}
            return {"picked": ""}
    except Exception:
        pass

    # 2. Windows PowerShell native FolderBrowserDialog fallback (browser dev mode)
    if sys.platform == "win32":
        safe_init = initial.replace("'", "''")
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$d.Description = '选择项目工作目录'; "
            f"$d.SelectedPath = '{safe_init}'; "
            "$d.ShowNewFolderButton = $true; "
            "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }"
        )
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-Command", ps_script],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
                **app_config.hidden_subprocess_kwargs(),
            )
            picked = proc.stdout.strip().splitlines()[-1].strip() if proc.stdout.strip() else ""
            return {"picked": picked}
        except Exception as exc:
            raise HTTPException(500, f"打开文件夹选择器失败: {exc}")

    return {"picked": ""}


# --- Team Preset Export / Import (P2-1) ---

class TeamPresetAgent(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    role_title: str = Field(default="专家助手", max_length=80)
    avatar_color: str = "#3370ff"
    avatar_url: str = ""
    system_prompt: str = Field(..., min_length=1)
    engine: str = "codex"
    model: str = ""
    reasoning_effort: str = "low"
    can_execute_code: bool = False
    allow_native_skills: bool = True


class TeamPresetPayload(BaseModel):
    schema_version: str = "ai-company-hub.team-preset.v1"
    orchestrator: Optional[dict[str, Any]] = None
    agents: list[TeamPresetAgent] = Field(default_factory=list)


@router.get("/api/system/presets/team")
def export_team_preset():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM agents ORDER BY created_at ASC").fetchall()
        orc_row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'orchestrator_config_json'"
        ).fetchone()
    agents_out = []
    for r in rows:
        keys = r.keys()
        raw_avatar = (r["avatar_url"] or "") if "avatar_url" in keys else ""
        # Keep emoji/preset/data-URI avatars portable; drop local server-bound image URLs
        portable_avatar = raw_avatar if not raw_avatar.startswith("/api/") else ""
        agents_out.append(
            {
                "name": r["name"],
                "role_title": r["role_title"],
                "avatar_color": r["avatar_color"],
                "avatar_url": portable_avatar,
                "system_prompt": r["system_prompt"],
                "engine": r["engine"],
                "model": r["model"] or "",
                "reasoning_effort": r["reasoning_effort"] or "low",
                "can_execute_code": bool(r["can_execute_code"]),
                "allow_native_skills": bool(r["allow_native_skills"]) if "allow_native_skills" in keys else True,
            }
        )
    orc_data = None
    if orc_row:
        try:
            orc_data = json.loads(orc_row["value"])
        except Exception:
            orc_data = None
    return {
        "schema_version": "ai-company-hub.team-preset.v1",
        "exported_at": utc_now(),
        "orchestrator": orc_data,
        "agents": agents_out,
    }


@router.post("/api/system/presets/team")
def import_team_preset(body: TeamPresetPayload):
    if not body.agents:
        raise HTTPException(400, "模板中没有可导入的员工角色")
    created = 0
    updated = 0
    now = utc_now()
    valid_engines = {"workbuddy","claude_code","codex", "antigravity", "openai_compat", "mock"}
    valid_efforts = {"minimal","none", "low", "medium", "high", "xhigh", "max", "ultra"}

    with db_session() as conn:
        existing_by_name = {
            r["name"].strip().lower(): r["id"]
            for r in conn.execute("SELECT id, name FROM agents").fetchall()
        }
        for ag in body.agents:
            eng = ag.engine if ag.engine in valid_engines else "codex"
            eff = ag.reasoning_effort if ag.reasoning_effort in valid_efforts else "low"
            key = ag.name.strip().lower()
            if key in existing_by_name:
                aid = existing_by_name[key]
                conn.execute(
                    """
                    UPDATE agents
                    SET role_title = ?, avatar_color = ?, system_prompt = ?,
                        engine = ?, model = ?, reasoning_effort = ?,
                        can_execute_code = ?, allow_native_skills = ?
                    WHERE id = ?
                    """,
                    (
                        ag.role_title,
                        ag.avatar_color,
                        ag.system_prompt,
                        eng,
                        ag.model,
                        eff,
                        int(ag.can_execute_code),
                        int(ag.allow_native_skills),
                        aid,
                    ),
                )
                updated += 1
            else:
                aid = f"agent-{uuid.uuid4().hex[:6]}"
                conn.execute(
                    """
                    INSERT INTO agents (
                        id, name, role_title, avatar_color, avatar_url, system_prompt,
                        engine, model, reasoning_effort, can_execute_code,
                        allow_native_skills, enabled_skills_json, enabled_plugins_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?)
                    """,
                    (
                        aid,
                        ag.name.strip(),
                        ag.role_title,
                        ag.avatar_color,
                        ag.avatar_url,
                        ag.system_prompt,
                        eng,
                        ag.model,
                        eff,
                        int(ag.can_execute_code),
                        int(ag.allow_native_skills),
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO channels (
                        id, name, type, dm_agent_id, description, max_rounds, window_size,
                        rolling_summary, summary_msg_id, workspace_path, github_url,
                        drive_sync_path, member_agent_ids_json, created_at
                    ) VALUES (?, ?, 'dm', ?, ?, 1, 12, '', 0, '', '', '', ?, ?)
                    """,
                    (
                        f"dm-{aid}",
                        f"私聊 · {ag.name.strip()}",
                        aid,
                        f"与 {ag.name.strip()}（{ag.role_title}）的一对一私聊通道。",
                        json.dumps([aid]),
                        now,
                    ),
                )
                existing_by_name[key] = aid
                created += 1

        if body.orchestrator and isinstance(body.orchestrator, dict):
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('orchestrator_config_json', ?)",
                (json.dumps(body.orchestrator, ensure_ascii=False),),
            )
    return {"ok": True, "created": created, "updated": updated, "total": created + updated}


# --- Global & Per-Channel Message Search (P2-2) ---

@router.get("/api/system/messages/search")
def search_messages(q: str, channel_id: str = "", limit: int = 40):
    term = (q or "").strip()
    if not term:
        return []
    safe_limit = max(1, min(int(limit or 40), 100))
    like_pat = f"%{term}%"
    with db_session() as conn:
        if channel_id:
            rows = conn.execute(
                """
                SELECT m.*, c.name AS channel_name
                FROM messages m
                JOIN channels c ON c.id = m.channel_id
                WHERE m.channel_id = ?
                  AND m.content LIKE ?
                  AND NOT (m.sender_type = 'system' AND m.content LIKE '%[PASS]%')
                ORDER BY m.id DESC
                LIMIT ?
                """,
                (channel_id, like_pat, safe_limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT m.*, c.name AS channel_name
                FROM messages m
                JOIN channels c ON c.id = m.channel_id
                WHERE m.content LIKE ?
                  AND NOT (m.sender_type = 'system' AND m.content LIKE '%[PASS]%')
                ORDER BY m.id DESC
                LIMIT ?
                """,
                (like_pat, safe_limit),
            ).fetchall()
    out = []
    for r in rows:
        item = enrich_message_row(r)
        out.append(item)
    return out


# --- 1-Click Local Web Project Preview & Managed Dev Server (P2-4) ---

def _pick_free_port(preferred_start: int = 5175) -> int:
    for p in range(preferred_start, preferred_start + 40):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _kill_preview_proc(proc: subprocess.Popen) -> None:
    try:
        if proc.poll() is not None:
            return
        if sys.platform == "win32":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=5,
                **app_config.hidden_subprocess_kwargs(),
            )
        else:
            proc.terminate()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _urlopen_local(url: str, timeout: float = 0.6):
    """Probes local 127.0.0.1 preview server bypassing any HTTP_PROXY / WinINET system proxy."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    return opener.open(url, timeout=timeout)


class _QuietStaticHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".wasm": "application/wasm",
        ".mjs": "application/javascript",
        ".js": "application/javascript",
        ".hdr": "application/octet-stream",
    }

    def log_message(self, format: str, *args: Any) -> None:
        return


def _start_static_http_server(root_dir: Path, port: int) -> tuple[ThreadingHTTPServer, threading.Thread]:
    handler = partial(_QuietStaticHandler, directory=str(root_dir))
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
    httpd.daemon_threads = True
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, thread


def _kill_preview_entry(info: dict[str, Any]) -> None:
    if info.get("httpd"):
        try:
            info["httpd"].shutdown()
            info["httpd"].server_close()
        except Exception:
            pass
    if info.get("proc"):
        _kill_preview_proc(info["proc"])


def _is_preview_alive(info: dict[str, Any]) -> bool:
    if info.get("httpd"):
        t = info.get("thread")
        return bool(t and t.is_alive())
    proc = info.get("proc")
    return bool(proc and proc.poll() is None)


def stop_preview_for_channel(channel_id: str) -> bool:
    ch_lock = _get_preview_channel_lock(channel_id)
    with ch_lock:
        with _PREVIEW_LOCK:
            info = _PREVIEW_SERVERS.pop(channel_id, None)
        if info:
            _kill_preview_entry(info)
            return True
    return False


def stop_all_preview_servers() -> None:
    with _PREVIEW_LOCK:
        items = list(_PREVIEW_SERVERS.items())
        _PREVIEW_SERVERS.clear()
    for _, info in items:
        if info:
            _kill_preview_entry(info)


def _get_channel_workspace(channel_id: str) -> Path:
    with db_session() as conn:
        ch = conn.execute(
            "SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)
        ).fetchone()
    if not ch or not ch["workspace_path"]:
        raise HTTPException(404, "当前群未绑定工作区")
    ws = Path(ch["workspace_path"])
    if not ws.is_dir():
        raise HTTPException(404, "工作区目录不存在")
    return ws


def _detect_preview_capabilities(ws: Path) -> dict[str, Any]:
    pkg_json = ws / "package.json"
    has_dev_script = False
    is_vite = False
    if pkg_json.is_file():
        try:
            pkg = json.loads(pkg_json.read_text(encoding="utf-8", errors="replace"))
            scripts = pkg.get("scripts") or {}
            dev_cmd = str(scripts.get("dev") or "")
            has_dev_script = bool(dev_cmd.strip())
            is_vite = "vite" in dev_cmd.lower()
        except Exception:
            pass
    dist_index = ws / "dist" / "index.html"
    root_index = ws / "index.html"
    static_root = "dist" if dist_index.is_file() else ("root" if root_index.is_file() else "")
    return {
        "has_dev_script": has_dev_script,
        "is_vite": is_vite,
        "has_static": bool(static_root),
        "static_root": static_root,
    }


@router.get("/api/system/preview/{channel_id}/status")
def get_preview_status(channel_id: str):
    ws = _get_channel_workspace(channel_id)
    caps = _detect_preview_capabilities(ws)
    with _PREVIEW_LOCK:
        running = _PREVIEW_SERVERS.get(channel_id)
        if running and not _is_preview_alive(running):
            _PREVIEW_SERVERS.pop(channel_id, None)
            running = None
    default_mode = (
        "dev_server"
        if (caps["has_dev_script"] and caps["is_vite"] and (ws / "node_modules").is_dir())
        else ("static" if caps["has_static"] else "none")
    )
    return {
        "running": bool(running),
        "mode": running["mode"] if running else default_mode,
        "url": running["url"] if running else "",
        **caps,
    }


@router.post("/api/system/preview/{channel_id}/start")
def start_preview_server(channel_id: str):
    ws = _get_channel_workspace(channel_id)
    caps = _detect_preview_capabilities(ws)
    ch_lock = _get_preview_channel_lock(channel_id)

    with ch_lock:
        with _PREVIEW_LOCK:
            existing = _PREVIEW_SERVERS.get(channel_id)
        if existing and _is_preview_alive(existing):
            return {"ok": True, "mode": existing["mode"], "url": existing["url"]}
        if existing:
            with _PREVIEW_LOCK:
                _PREVIEW_SERVERS.pop(channel_id, None)
            _kill_preview_entry(existing)

        if caps["has_dev_script"] and caps["is_vite"] and (ws / "node_modules").is_dir():
            port = _pick_free_port(5175)
            npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
            cmd = [npm_cmd, "run", "dev", "--", "--port", str(port), "--host", "127.0.0.1"]
            proc = subprocess.Popen(
                cmd,
                cwd=str(ws),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=app_config.build_subprocess_env(),
                **app_config.hidden_subprocess_kwargs(),
            )
            url = f"http://127.0.0.1:{port}"
            deadline = time.monotonic() + 10.0
            ready = False
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    break
                try:
                    with _urlopen_local(url, timeout=0.6) as resp:
                        if resp.status < 500:
                            ready = True
                            break
                except Exception:
                    time.sleep(0.25)
            if ready:
                with _PREVIEW_LOCK:
                    _PREVIEW_SERVERS[channel_id] = {
                        "mode": "dev_server",
                        "proc": proc,
                        "port": port,
                        "url": url,
                        "cwd": str(ws),
                    }
                return {"ok": True, "mode": "dev_server", "url": url}
            _kill_preview_proc(proc)

        # Dedicated local static HTTP server mounted at root `/` so Vite `/assets/...` paths never 404 or white-screen!
        if caps["has_static"]:
            static_dir = (ws / "dist") if caps["static_root"] == "dist" else ws
            port = _pick_free_port(5220)
            httpd, thread = _start_static_http_server(static_dir, port)
            url = f"http://127.0.0.1:{port}/"
            with _PREVIEW_LOCK:
                _PREVIEW_SERVERS[channel_id] = {
                    "mode": "static",
                    "httpd": httpd,
                    "thread": thread,
                    "port": port,
                    "url": url,
                    "cwd": str(static_dir),
                }
            return {"ok": True, "mode": "static", "url": url}

    raise HTTPException(
        400,
        "当前工作区未检测到可预览的 dist/index.html、index.html 或已安装依赖的 Vite dev 脚本。",
    )


@router.post("/api/system/preview/{channel_id}/stop")
def stop_preview_server(channel_id: str):
    stopped = stop_preview_for_channel(channel_id)
    return {"ok": True, "stopped": stopped}


@router.get("/preview-static/{channel_id}/{rel_path:path}", include_in_schema=False)
def serve_preview_static(channel_id: str, rel_path: str):
    ws = _get_channel_workspace(channel_id)
    root = (ws / "dist") if (ws / "dist" / "index.html").is_file() else ws
    root_resolved = root.resolve()
    target = (root / (rel_path or "index.html")).resolve()
    if target != root_resolved and root_resolved not in target.parents:
        raise HTTPException(403, "非法预览路径")
    if not target.is_file():
        raise HTTPException(404, "Preview asset not found")
    ext = target.suffix.lower()
    extra_mime = {
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".wasm": "application/wasm",
        ".mjs": "application/javascript",
        ".js": "application/javascript",
    }
    media = extra_mime.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    return FileResponse(str(target), media_type=media)
