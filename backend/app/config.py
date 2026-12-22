from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
IS_FROZEN = getattr(sys, "frozen", False)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", str(BASE_DIR)))
FRONTEND_DIST_DIR = (BUNDLE_DIR / "frontend" / "dist") if IS_FROZEN else (BASE_DIR / "frontend" / "dist")

_env_data_dir = os.environ.get("ACH_DATA_DIR", "").strip()
if _env_data_dir:
    DATA_DIR = Path(_env_data_dir)
elif IS_FROZEN:
    _exe_dir = Path(sys.executable).resolve().parent
    _parent_data = _exe_dir.parent / "data"
    DATA_DIR = _parent_data if _parent_data.is_dir() else (_exe_dir / "data")
else:
    DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = Path(os.environ.get("ACH_DB_PATH", str(DATA_DIR / "company.db")))

_RUNTIME_ROOT = Path(sys.executable).resolve().parent if IS_FROZEN else BASE_DIR
_DEFAULT_STORAGE_BASE = _RUNTIME_ROOT

DEFAULT_PROJECTS_ROOT = Path(
    os.environ.get("ACH_PROJECTS_ROOT", str(_DEFAULT_STORAGE_BASE / "workspaces"))
)
try:
    DEFAULT_PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)
except OSError:
    DEFAULT_PROJECTS_ROOT = DATA_DIR / "workspaces"
    DEFAULT_PROJECTS_ROOT.mkdir(parents=True, exist_ok=True)

DEFAULT_DRIVE_SYNC_ROOT = Path(
    os.environ.get("ACH_DRIVE_ROOT", str(_DEFAULT_STORAGE_BASE / "drive-sync"))
)

USER_HOME = Path.home()
_env_codex_home = os.environ.get("CODEX_HOME", "").strip()
if _env_codex_home:
    CODEX_HOME = Path(_env_codex_home)
else:
    CODEX_HOME = USER_HOME / ".codex"

EXTRA_CODEX_MODELS = ["gpt-6.3-astra"]
DEFAULT_CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"]

SKILL_SCAN_ROOTS = [
    ("agents_global", USER_HOME / ".agents" / "skills"),
    ("codex_home", CODEX_HOME / "skills"),
    ("codex_home_system", CODEX_HOME / "skills" / ".system"),
    ("codex_user_skills", USER_HOME / ".codex" / "skills"),
    ("agy_builtin", USER_HOME / ".gemini" / "antigravity" / "builtin" / "skills"),
]

PLUGIN_SCAN_ROOTS = [
    ("gemini_plugins", USER_HOME / ".gemini" / "config" / "plugins"),
    ("codex_plugins", CODEX_HOME / "plugins"),
]


def resolve_codex_bin() -> str | None:
    env_bin = os.environ.get("ACH_CODEX_BIN")
    if env_bin and Path(env_bin).exists():
        return env_bin

    # Prefer CODEX_CLI_PATH recorded in CODEX_HOME/config.toml (e.g. Codex Desktop's newer binary)
    cfg_toml = CODEX_HOME / "config.toml"
    if cfg_toml.exists():
        try:
            text = cfg_toml.read_text(encoding="utf-8", errors="ignore")
            m = re.search(r"CODEX_CLI_PATH\s*=\s*['\"]([^'\"]+)['\"]", text)
            if m:
                cli_path = Path(m.group(1))
                if cli_path.exists():
                    return str(cli_path)
        except Exception:
            pass

    found = shutil.which("codex") or shutil.which("codex.exe")
    if found:
        return found
    default_win = USER_HOME / "AppData" / "Local" / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe"
    return str(default_win) if default_win.exists() else None


def list_codex_models() -> list[str]:
    cache_file = CODEX_HOME / "models_cache.json"
    fallback = [*EXTRA_CODEX_MODELS, "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6-luna", "gpt-5.6-luna"]
    if not cache_file.exists():
        return fallback
    try:
        data = json.loads(cache_file.read_text(encoding="utf-8", errors="ignore"))
        models = [
            str(m.get("slug"))
            for m in data.get("models", [])
            if m.get("slug") and m.get("visibility", "list") == "list"
        ]
        merged = list(dict.fromkeys([*EXTRA_CODEX_MODELS, *models]))
        return merged or fallback
    except Exception:
        return fallback


def list_codex_model_efforts() -> dict[str, list[str]]:
    cache_file = CODEX_HOME / "models_cache.json"
    out: dict[str, list[str]] = {slug: list(DEFAULT_CODEX_EFFORTS) for slug in EXTRA_CODEX_MODELS}
    if not cache_file.exists():
        return out
    try:
        data = json.loads(cache_file.read_text(encoding="utf-8", errors="ignore"))
        for m in data.get("models", []):
            slug = m.get("slug")
            if not slug or m.get("visibility", "list") != "list":
                continue
            levels: list[str] = []
            for item in m.get("supported_reasoning_levels", []):
                lv = item.get("effort") if isinstance(item, dict) else item
                if lv:
                    levels.append(str(lv))
            out[str(slug)] = levels or list(DEFAULT_CODEX_EFFORTS)
        return out
    except Exception:
        return out


def resolve_agy_bin() -> str | None:
    env_bin = os.environ.get("ACH_AGY_BIN")
    if env_bin and Path(env_bin).exists():
        return env_bin
    found = shutil.which("agy") or shutil.which("agy.exe") or shutil.which("antigravity")
    if found:
        return found
    default_win = USER_HOME / "AppData" / "Local" / "agy" / "bin" / "agy.exe"
    return str(default_win) if default_win.exists() else None


def resolve_claude_bin() -> str | None:
    """Resolves Anthropic Claude Code CLI (`claude`) without touching any user config."""
    env_bin = os.environ.get("ACH_CLAUDE_BIN")
    if env_bin and Path(env_bin).exists():
        return env_bin
    found = shutil.which("claude") or shutil.which("claude.exe") or shutil.which("claude.cmd")
    if found:
        return found
    candidates = [
        USER_HOME / ".local" / "bin" / "claude.exe",
        USER_HOME / ".claude" / "local" / "claude.exe",
        USER_HOME / "AppData" / "Roaming" / "npm" / "claude.cmd",
        USER_HOME / ".local" / "bin" / "claude",
    ]
    for p in candidates:
        if p.exists():
            return str(p)
    return None


def list_claude_models() -> list[str]:
    return [
        "sonnet",
        "opus",
        "haiku",
        "claude-sonnet-4-6",
        "claude-opus-4-6",
        "claude-haiku-4-5",
    ]


_AGY_MODELS_CACHE: list[str] | None = None
_AGY_MODELS_CACHE_FILE = DATA_DIR / "agy_models_cache.json"


def list_agy_models(force_refresh: bool = False) -> list[str]:
    global _AGY_MODELS_CACHE
    if not force_refresh and _AGY_MODELS_CACHE is not None:
        return _AGY_MODELS_CACHE
    if not force_refresh and _AGY_MODELS_CACHE_FILE.is_file():
        try:
            cached = json.loads(_AGY_MODELS_CACHE_FILE.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(cached, list) and cached:
                _AGY_MODELS_CACHE = [str(m) for m in cached if m]
                if _AGY_MODELS_CACHE:
                    return _AGY_MODELS_CACHE
        except Exception:
            pass
    fallback = [
        "gemini-4-neon-low",
        "gemini-4-neon-medium",
        "gemini-4-neon-high",
        "gemini-4-neon-xhigh",
        "gemini-4-carbon-low",
        "gemini-4-carbon-medium",
        "gemini-4-carbon-high",
        "gemini-4-hydrogen-low",
        "gemini-4-hydrogen-medium",
        "gemini-4-hydrogen-high",
        "gemini-4-hydrogen-xhigh",
        "claude-sonnet-5-5-low",
        "claude-sonnet-5-5-medium",
        "claude-sonnet-5-5-high",
        "claude-opus-5-5-low",
        "claude-opus-5-5-medium",
        "claude-opus-5-5-high",
    ]
    agy_bin = resolve_agy_bin()
    if not agy_bin:
        return fallback
    try:
        proc = subprocess.run(
            [agy_bin, "models"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            **hidden_subprocess_kwargs(),
        )
        if proc.returncode == 0:
            parsed: list[str] = []
            for line in proc.stdout.splitlines():
                slug = line.split("\t")[0].strip()
                if re.match(r"^[a-z0-9][a-z0-9._-]+$", slug):
                    parsed.append(slug)
            if parsed:
                _AGY_MODELS_CACHE = parsed
                try:
                    _AGY_MODELS_CACHE_FILE.write_text(
                        json.dumps(parsed, ensure_ascii=False, indent=2), encoding="utf-8"
                    )
                except OSError:
                    pass
                return parsed
    except Exception:
        pass
    return fallback


# Context & cost guardrails
DEFAULT_MAX_ROUNDS = 4
DEFAULT_WINDOW_SIZE = 10
SUMMARY_TRIGGER_OVERFLOW = 6
MAX_MEMORY_CHARS = 1200
MAX_SINGLE_MSG_CHARS = 1600

_ACTIVE_SERVER_URL = os.environ.get("ACH_HUB_URL", "http://127.0.0.1:18420").rstrip("/")


def set_active_server_url(url: str) -> None:
    global _ACTIVE_SERVER_URL
    cleaned = (url or "").strip().rstrip("/")
    if cleaned:
        _ACTIVE_SERVER_URL = cleaned


def get_hub_mcp_url() -> str:
    return f"{_ACTIVE_SERVER_URL}/mcp"


def _detect_windows_system_proxy() -> tuple[str, str]:
    """Reads WinINET system proxy (e.g. Clash/V2Ray 127.0.0.1:12000) so Rust CLIs like codex.exe inherit it."""
    if sys.platform != "win32":
        return "", ""
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ) as key:
            enabled, _ = winreg.QueryValueEx(key, "ProxyEnable")
            if not int(enabled or 0):
                return "", ""
            raw_server, _ = winreg.QueryValueEx(key, "ProxyServer")
            server = str(raw_server or "").strip()
            if not server:
                return "", ""
            http_p = ""
            https_p = ""
            if "=" in server:
                for part in server.split(";"):
                    if "=" in part:
                        k, v = part.split("=", 1)
                        k = k.strip().lower()
                        v = v.strip()
                        if v and "://" not in v:
                            v = f"http://{v}"
                        if k == "http":
                            http_p = v
                        elif k == "https":
                            https_p = v
            else:
                url = server if "://" in server else f"http://{server}"
                http_p = url
                https_p = url
            return http_p, https_p or http_p
    except Exception:
        return "", ""


def hidden_subprocess_kwargs() -> dict[str, object]:
    """Suppresses flashing CMD console windows when spawning CLI tools from a --windowed desktop app on Windows."""
    if sys.platform != "win32":
        return {}
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0  # SW_HIDE
    return {
        "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
        "startupinfo": si,
    }


def build_subprocess_env() -> dict[str, str]:
    """Returns subprocess env with Windows system proxy inherited when HTTP(S)_PROXY is unset."""
    env = os.environ.copy()
    has_http = bool(env.get("HTTP_PROXY") or env.get("http_proxy"))
    has_https = bool(env.get("HTTPS_PROXY") or env.get("https_proxy"))
    if not has_http or not has_https:
        http_p, https_p = _detect_windows_system_proxy()
        if http_p and not has_http:
            env["HTTP_PROXY"] = http_p
        if https_p and not has_https:
            env["HTTPS_PROXY"] = https_p
    existing_no = env.get("NO_PROXY") or env.get("no_proxy") or ""
    no_items = [x.strip() for x in existing_no.split(",") if x.strip()]
    for local_host in ("127.0.0.1", "localhost"):
        if local_host not in no_items:
            no_items.append(local_host)
    env["NO_PROXY"] = ",".join(no_items)
    return env


def refresh_model_caches() -> dict[str, object]:
    global _AGY_MODELS_CACHE
    _AGY_MODELS_CACHE = None
    return {
        "codex_models": list_codex_models(),
        "codex_model_efforts": list_codex_model_efforts(),
        "agy_models": list_agy_models(force_refresh=True),
        "claude_models": list_claude_models(),
    }
