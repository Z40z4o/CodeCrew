# CodeCrew · Quick start / 快速开始

**[仅限非商业使用](LICENSE)** · 商业使用须事先取得书面授权。此前发布的 v1.0.0 仍沿用原 MIT 许可。

**[Non-commercial use only](LICENSE)** · Commercial use requires prior written permission. The previously released v1.0.0 retains its original MIT license.

[English](README.md) · [简体中文](README.zh-CN.md)

| Distribution / 版本 | How to start | 启动方法 |
| --- | --- | --- |
| Standalone / 单文件版 | Copy CodeCrew.exe to your desktop and open it. | 直接把 CodeCrew.exe 复制到桌面，双击打开。 |
| Folder / 文件夹版 | Keep _internal next to CodeCrew.exe. Create a desktop shortcut. | 保留同级 _internal 文件夹，桌面上放快捷方式。 |
| Source / 源码版 | Run Setup-CodeCrew.cmd, then Start-CodeCrew.cmd. | 首次运行 Setup-CodeCrew.cmd，之后用 Start-CodeCrew.cmd 启动。 |

Windows desktop builds need [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) and .NET Framework. Install [Git for Windows](https://git-scm.com/download/win) for coding tasks. Select Mock for all participants to test without an account. Live agents use your own CLI login or API credentials.

Windows 桌面版需要 WebView2 和 .NET Framework。执行代码任务需要 Git。试用时可将所有参与成员切换为 Mock，真实模型需自行登录 CLI 或配置 API。桌面版启动日志默认在 `%LOCALAPPDATA%\CodeCrewFixed\data\desktop.log`。

## 从源码运行

安装 Python 3.11 以上版本、Node.js 和 Git。克隆仓库后运行安装脚本，它会创建虚拟环境、安装依赖并构建前端。源码版数据默认保存在项目下的 data 文件夹。需要打包时，先在虚拟环境中安装 PyInstaller，运行 build-desktop.ps1，默认生成 `dist-exe\CodeCrew.exe`。选择 `-Mode OneDir` 时需分发整个 `dist-exe\CodeCrew` 文件夹。

# CodeCrew Quick Start

## Source prerequisites
- **Python 3.11+**
- **Node.js 18+** (with `npm`)
- **Git** (Git for Windows on Windows)
- At least one local coding CLI (`codex`, `claude`, or `agy`) or an OpenAI-compatible API key (`ACH_OPENAI_API_KEY`). You can also test immediately with the built-in `mock` engine.

---

## Windows from source
1. Clone this repository:
   ```powershell
   git clone https://github.com/Z40z4o/CodeCrew.git
   cd CodeCrew
   ```
2. Double-click **`Setup-CodeCrew.cmd`** (creates `backend\.venv`, installs Python dependencies, and builds `frontend\dist`).
3. Double-click **`Start-CodeCrew.cmd`** to launch the CodeCrew desktop window.

---

## macOS / Linux (or Web Mode)
```bash
git clone https://github.com/Z40z4o/CodeCrew.git
cd CodeCrew

# 1. Backend environment
python3 -m venv backend/.venv
source backend/.venv/bin/activate
pip install -r backend/requirements.txt

# 2. Frontend build
cd frontend && npm ci && npm run build && cd ..

# 3. Launch server (open http://127.0.0.1:8000)
uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

---

## Packaging & Verification
- **Run full backend test suite**:
  ```powershell
  Push-Location backend
  .\.venv\Scripts\python.exe -m pytest tests/ -v
  Pop-Location
  ```
- **Verify embedded desktop server**:
  ```powershell
  backend\.venv\Scripts\python.exe backend\desktop_app.py --check-server
  ```
- **Build Windows desktop package**:
  ```powershell
  backend\.venv\Scripts\python.exe -m pip install pyinstaller
  .\build-desktop.ps1                 # dist-exe\CodeCrew.exe
  .\build-desktop.ps1 -Mode OneDir    # dist-exe\CodeCrew\CodeCrew.exe + _internal
  ```
