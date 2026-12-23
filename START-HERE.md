# CodeCrew Quick Start

## Prerequisites
- **Python 3.11+**
- **Node.js 18+** (with `npm`)
- **Git** (Git for Windows on Windows)
- At least one local coding CLI (`codex`, `claude`, or `agy`) or an OpenAI-compatible API key (`ACH_OPENAI_API_KEY`). You can also test immediately with the built-in `mock` engine.

---

## Windows (One-Click)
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
  cd backend
  .\.venv\Scripts\python.exe -m pytest tests/ -v
  ```
- **Verify embedded desktop server**:
  ```powershell
  backend\.venv\Scripts\python.exe backend\desktop_app.py --check-server
  ```
- **Build Windows desktop package**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1
  ```
