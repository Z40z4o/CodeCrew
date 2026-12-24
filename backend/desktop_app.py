from __future__ import annotations

import argparse
import faulthandler
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

IS_FROZEN = getattr(sys, "frozen", False)
BACKEND_DIR = Path(__file__).resolve().parent
if not IS_FROZEN:
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))
    sys.argv[0] = str(Path(sys.argv[0]).resolve())
    os.chdir(str(BACKEND_DIR))
elif sys.platform == "win32":
    home = Path(os.environ["LOCALAPPDATA"]) / "CodeCrewFixed"
    for key, relative in {"DATA_DIR":"data", "DB_PATH":"data/company.db",
                          "PROJECTS_ROOT":"workspaces", "DRIVE_ROOT":"drive-sync"}.items():
        os.environ.setdefault("ACH_" + key, str(home / relative))


def _resolve_early_log_path() -> Path:
    env_dir = os.environ.get("ACH_DATA_DIR", "").strip()
    if env_dir:
        d = Path(env_dir)
    elif IS_FROZEN:
        exe_dir = Path(sys.executable).resolve().parent
        parent_data = exe_dir.parent / "data"
        d = parent_data if parent_data.is_dir() else (exe_dir / "data")
    else:
        d = BACKEND_DIR.parent / "data"
    try:
        d.mkdir(parents=True, exist_ok=True)
        return d / "desktop.log"
    except OSError:
        fallback = Path.home() / ".ai-company-hub"
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback / "desktop.log"


def _init_rolling_stdio(max_bytes: int = 2 * 1024 * 1024) -> None:
    """Redirects windowed (--noconsole) None stdout/stderr to a 2MB-capped rolling data/desktop.log."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    log_path = _resolve_early_log_path()
    try:
        if log_path.is_file() and log_path.stat().st_size > max_bytes:
            tail = log_path.read_bytes()[-(max_bytes // 2) :]
            log_path.write_bytes(b"...[log rotated]...\n" + tail)
        fh = open(log_path, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = fh
        if sys.stderr is None:
            sys.stderr = fh
        try:
            faulthandler.enable(file=fh)
        except Exception:
            pass
    except OSError:
        if sys.stdout is None:
            sys.stdout = open(os.devnull, "w", encoding="utf-8")
        if sys.stderr is None:
            sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _install_no_console_subprocess_guard() -> None:
    """Global Windows desktop safeguard: prevents ANY child subprocess from flashing a black CMD console window."""
    if sys.platform != "win32":
        return
    if getattr(subprocess.Popen.__init__, "_ach_no_console_patched", False):
        return
    orig_init = subprocess.Popen.__init__
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    new_console = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)

    def _patched_init(self, *pargs, **kwargs):
        args = pargs[0] if pargs else kwargs.get("args")
        cmd0 = ""
        if isinstance(args, (list, tuple)) and args:
            cmd0 = str(args[0]).lower()
        elif isinstance(args, (str, os.PathLike)):
            cmd0 = str(args).strip().lower()
        is_explorer = "explorer.exe" in cmd0 or cmd0.endswith("\\explorer") or cmd0 == "explorer"
        if not is_explorer:
            flags = int(kwargs.get("creationflags") or 0)
            if not (flags & (no_window | new_console)):
                kwargs["creationflags"] = flags | no_window
            if kwargs.get("startupinfo") is None:
                si = subprocess.STARTUPINFO()
                si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                si.wShowWindow = 0
                kwargs["startupinfo"] = si
        return orig_init(self, *pargs, **kwargs)

    _patched_init._ach_no_console_patched = True  # type: ignore[attr-defined]
    subprocess.Popen.__init__ = _patched_init  # type: ignore[method-assign]


_init_rolling_stdio()
_install_no_console_subprocess_guard()

import uvicorn  # noqa: E402
from app.config import BUNDLE_DIR, DATA_DIR, FRONTEND_DIST_DIR, set_active_server_url  # noqa: E402
from app.main import app as fastapi_app  # noqa: E402


def _resolve_icon_path() -> str | None:
    candidates = [
        BUNDLE_DIR / "assets" / "app_icon.ico",
        BACKEND_DIR.parent / "assets" / "app_icon.ico",
    ]
    for p in candidates:
        if p.is_file():
            return str(p)
    return None


def _pick_port(preferred: int = 18420) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("127.0.0.1", preferred))
            return preferred
        except OSError:
            pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _urlopen_local(url: str, timeout: float = 1.5):
    """Probes local 127.0.0.1 backend bypassing any Windows system proxy / HTTP_PROXY."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    return opener.open(url, timeout=timeout)


def _wait_for_ready(url: str, timeout_sec: float = 15.0) -> None:
    deadline = time.monotonic() + timeout_sec
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with _urlopen_local(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception as exc:
            last_err = exc
            time.sleep(0.15)
    raise RuntimeError(f"Desktop backend failed to start at {url}: {last_err}")


def main() -> int:
    parser = argparse.ArgumentParser(description="AI Company Hub Desktop App")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Start embedded server, verify SPA and API responses, then exit cleanly.",
    )
    parser.add_argument(
        "--check-file",
        default="",
        help="Optional output path to record check status (useful for windowed --noconsole builds).",
    )
    parser.add_argument("--check-server", action="store_true", help="Test the embedded HTTP server without loading the native GUI.")
    args = parser.parse_args()

    dist_index = FRONTEND_DIST_DIR / "index.html"
    if not dist_index.is_file():
        print(
            f"[ERROR] Missing built frontend at {dist_index}. Run build-desktop.ps1 first.",
            file=sys.stderr,
        )
        return 1

    window_title = "CodeCrew · AI 研发团队工作台"
    mutex = None
    if not (args.check or args.check_server) and sys.platform == "win32":
        import ctypes

        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("AICompanyHub.Desktop.1")
        except Exception:
            pass
        mutex = ctypes.windll.kernel32.CreateMutexW(
            None, False, "Local\\CodeCrewFixed_Desktop_SingleInstance"
        )
        if ctypes.windll.kernel32.GetLastError() == 183:
            hwnd = ctypes.windll.user32.FindWindowW(None, window_title)
            if hwnd:
                ctypes.windll.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                ctypes.windll.user32.SetForegroundWindow(hwnd)
            if mutex:
                ctypes.windll.kernel32.CloseHandle(mutex)
            return 0

    port = _pick_port(18420)
    config = uvicorn.Config(fastapi_app, host="127.0.0.1", port=port, log_config=None)
    server = uvicorn.Server(config)
    def run_server():
        import asyncio
        async def serve():
            loop = asyncio.get_running_loop()
            def handle_error(loop, context):
                exc = context.get("exception")
                if (isinstance(exc, ConnectionResetError) and getattr(exc, "winerror", None) == 10054
                        and "_call_connection_lost" in context.get("message", "")):
                    return  # Peer already closed this socket during transport teardown.
                loop.default_exception_handler(context)
            loop.set_exception_handler(handle_error)
            await server.serve()
        asyncio.run(serve())
    thread = threading.Thread(target=run_server, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    set_active_server_url(base_url)
    try:
        _wait_for_ready(f"{base_url}/api/channels")
        if args.check or args.check_server:
            if args.check:
                import webview  # noqa: F401,E402

            with _urlopen_local(f"{base_url}/", timeout=3.0) as resp:
                html = resp.read().decode("utf-8", errors="replace")
                assert resp.status == 200 and '<div id="root">' in html
            with _urlopen_local(f"{base_url}/api/channels", timeout=3.0) as resp:
                assert resp.status == 200
            label = "DESKTOP_CHECK_OK" if args.check else "SERVER_CHECK_OK"
            line = f"{label} url={base_url} data_dir={DATA_DIR}"
            if args.check_file:
                out_p = Path(args.check_file)
                out_p.parent.mkdir(parents=True, exist_ok=True)
                out_p.write_text(line + "\n", encoding="utf-8")
            print(line)
            return 0

        import webview  # noqa: E402

        cache_dir = DATA_DIR / "webview_cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        icon_path = _resolve_icon_path()
        import json

        class LocalReferences:
            def pick_paths(self, folder=False):
                if window.get_current_url().rstrip("/") != base_url.rstrip("/"):
                    return []
                kind = webview.FileDialog.FOLDER if folder else webview.FileDialog.OPEN
                return list(window.create_file_dialog(kind, allow_multiple=not folder) or [])

            def copied_paths(self):
                # CF_HDROP supplies paths only, never file contents or clipboard text.
                if sys.platform != "win32" or window.get_current_url().rstrip("/") != base_url.rstrip("/"):
                    return []
                import ctypes as ct
                user = ct.windll.user32
                if not user.IsClipboardFormatAvailable(15) or not user.OpenClipboard(None):
                    return []
                try:
                    user.GetClipboardData.restype = ct.c_void_p
                    handle = user.GetClipboardData(15)
                    if not handle:
                        return []
                    query = ct.windll.shell32.DragQueryFileW
                    query.argtypes = [ct.c_void_p, ct.c_uint, ct.c_wchar_p, ct.c_uint]
                    paths = []
                    for i in range(query(handle, 0xFFFFFFFF, None, 0)):
                        buf = ct.create_unicode_buffer(query(handle, i, None, 0) + 1)
                        if query(handle, i, buf, len(buf)):
                            paths.append(buf.value)
                    return paths
                finally:
                    user.CloseClipboard()

        window = webview.create_window(
            window_title,
            url=base_url,
            width=1400,
            height=900,
            min_size=(1080, 680),
            text_select=True,
            js_api=LocalReferences(),
            background_color="#FFFFFF",
        )
        def on_drop(event):
            if window.get_current_url().rstrip("/") != base_url.rstrip("/"):
                return
            paths = [f["pywebviewFullPath"] for f in event["dataTransfer"].get("files", [])
                     if f.get("pywebviewFullPath")]
            window.evaluate_js("window.dispatchEvent(new CustomEvent('local-drop',{detail:" + json.dumps(paths) + "}))")

        def enable_drop():
            body = window.dom.body
            body.events.drop += on_drop

        window.events.loaded += enable_drop
        webview.start(
            gui="edgechromium",
            private_mode=False,
            storage_path=str(cache_dir),
            icon=icon_path,
        )
        return 0
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)
        if mutex and sys.platform == "win32":
            import ctypes

            ctypes.windll.kernel32.CloseHandle(mutex)


if __name__ == "__main__":
    raise SystemExit(main())
