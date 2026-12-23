<div align="center">

# CodeCrew

### Local-First Multi-Agent Coding Studio & Autopilot for Claude Code, Codex & Gemini

**Turn your existing CLI subscriptions (`claude`, `codex`, `agy`) into an autonomous AI engineering crew — with a Chief-of-Staff Manager Bot, parallel Git Worktrees, Dual-Engine Race Mode, Line-Level Diff Review, 70%+ token-saving context sync, and a built-in MCP bridge.**

**English** | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-0D9488.svg)](./LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11+-3776AB.svg)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg)](https://fastapi.tiangolo.com/)
[![MCP](https://img.shields.io/badge/MCP-7%20Tools-7C3AED.svg)](#built-in-hub-mcp-server)
[![Zero API Markup](https://img.shields.io/badge/Cost-Zero%20API%20Markup-E15A39.svg)](#why-codecrew)

</div>

---

> **TL;DR**: Stop juggling 5 terminal tabs for Claude Code, Codex, and Gemini. **CodeCrew** gives you a clean desktop studio (with **Simple / Pro** modes & **Porcelain Light / Obsidian Dark** themes) where a dedicated **Manager Bot** breaks down goals into a visual DAG, delegates code to specialists in isolated Git Worktrees, reviews diffs line-by-line, and delivers a 1-Minute Executive Digest — running 100% locally on the CLI plans you already pay for.

---

## Preview

### 1. Bento Home Launchpad & Decision Inbox
Launch a goal in plain language, pick a Manager Bot or scenario template, monitor live token/cache telemetry, and resolve cross-project human checkpoints from one unified dashboard.

![CodeCrew — Home Launchpad](./docs/screenshots/codecrew-home.png)

### 2. Visual DAG Flowchart · Dual-Engine Race Mode · Line-Level Diff Review
Track parallel stages in a live DAG blueprint, pit two engines head-to-head in **Race Mode** on isolated branches, click any file or diff line to attach inline review comments, and bounce them straight back to the agent's worktree session.

![CodeCrew — Flow DAG & Line-Level Diff Review](./docs/screenshots/codecrew-flow.png)

### 3. Dedicated Manager Bots · Customizable Stage Prompts · Autopilot Guardrails
Create reusable **Manager Bots (Chief of Staff)** with bound direct reports, effort ceilings, net token budgets, and **built-in + human-editable prompts** for **Planning (`Plan`)**, **Code Review (`Review`)**, and **Mid-Flight Pivots (`Pivot`)** — with backend-protected JSON schemas and 1-click Reset to Default.

![CodeCrew — Manager Bot & Customizable Prompts](./docs/screenshots/codecrew-manager.png)

---

## Why CodeCrew?

| Pain Point in Terminal CLIs / Single-Agent IDEs | How **CodeCrew** Solves It |
| --- | --- |
| **Juggling isolated CLI tabs** — Claude, Codex, and Gemini cannot see each other's specs or review notes | **Shared Studio + Living `.hub/SPEC.md`** — mix `claude_code`, `codex`, `antigravity (agy)`, and OpenAI-compatible APIs in one team |
| **Runaway token burn** — resending full chat history kills prompt cache hits and trips rate limits | **Native `--resume` sessions + Two-Tier Delta Sync + `rules_hash` hot sync** — preserves server-side prompt cache & slashes redundant input tokens |
| **Parallel agents breaking your branch** — concurrent edits collide on `main` | **Isolated Git Worktrees + `git merge-tree` preflight** — zero working-tree pollution until you approve & merge |
| **Babysitting every step manually** | **Chief-of-Staff Autopilot** — 3 autonomy tiers (`Strict` / `Balanced` / `Autonomous`), auto-reject/fix loops, auto-handoff on reject caps, and non-blocking option checkpoints |
| **Overwhelming UI for non-engineers OR too basic for devs** | **1-Click Simple / Pro Mode** — approachable plain-language Studio by default; flip to Pro for worktree branches, per-message model/effort overrides, and quality gates |

---

## Architecture

```mermaid
flowchart LR
    U["You (Desktop App or Browser)"] --> UI["CodeCrew React 19 + Tailwind Studio"]
    UI <-->|"HTTP + WebSocket"| API["FastAPI Orchestrator + SQLite (WAL)"]
    MCP["External MCP Clients (Claude Desktop / WorkBuddy)"] <-->|"/mcp (7 Tools)"| API
    API --> COS["Chief-of-Staff Engine (Custom Plan / Review / Pivot Prompts)"]
    API --> CTX["Context Engine: Native Resume + Two-Tier Delta Sync + rules_hash"]
    COS & CTX --> R1["Claude Code CLI (claude --resume)"]
    COS & CTX --> R2["Codex CLI (codex exec resume)"]
    COS & CTX --> R3["Antigravity / Gemini CLI (agy --resume)"]
    COS & CTX --> R4["OpenAI-Compatible API / Offline Mock"]
    R1 & R2 & R3 --> WT["Isolated Git Worktrees + L1/L2/L3 Gates + Line-Level Diff Review"]
```

---

## Core Capabilities

### 1. Multi-Engine Orchestration (`Claude Code` + `Codex` + `Antigravity` + API)
- Freely mix `claude_code` (zero `~/.claude` hook pollution), `codex` CLI, `antigravity` (`agy`) CLI, `openai_compat` API, and offline `mock` engines per specialist or Manager Bot.
- Multi-project workspaces + 1-on-1 member DMs, `@mention` parallel dispatch, zero-token duty routing, mid-stream **Queue Follow-up** & **Interrupt**, and 1-click **Retry / Switch Fallback Engine** on CLI errors.

### 2. Dedicated Manager Bots & Autopilot Mode
- **Reusable Manager Bot Entities**: Configure distinct management archetypes (*Delivery Chief*, *Architecture Gatekeeper*, *MVP Sprinter*), bind specific direct reports, and set default autonomy, effort ceiling, max rejects, max cycles, and net token budget.
- **Built-in Fixed + Human-Editable Stage Prompts**: Inspect and override the exact prompts used during **Task Decomposition (`Plan`)**, **Diff Review & Rejection (`Review`)**, and **Mid-Flight Change Triage (`Pivot`)** with 1-click Reset to Default. Backend automatically appends live rosters, specs, memories, and strict JSON output contracts so custom edits never break parsing.
- **Non-Blocking Checkpoints & Preference Memory**: Approve or pick between structured option cards while independent DAG branches keep progressing; check **"Remember"** to capture boss preferences into long-term Memory.
- **Mid-Flight Pivots & 1-Minute Executive Digest**: Inject new requirements mid-run without discarding finished tasks, and receive a concise Markdown Executive Digest saved to `.hub/MISSION-*-DIGEST.md`.

### 3. Closed-Loop Engineering Delivery
- **Visual DAG Flowchart & Dual-Engine Race Mode**: Visualize stages in real time, or run the exact same spec simultaneously on two agents in isolated branches to compare diffs side-by-side and merge the winner.
- **File-Level & Line-Level Diff Comment-to-Fix**: Collapse by file, click any file header or diff line to attach review comments, and click **Reject with Comments** to bounce precise `file:line` instructions back to the original worktree session.
- **Zero-Token Quality Gates (L1/L2/L3) & Live Local Preview**: Run deterministic build/lint/test commands after code tasks, inspect `.hub/SPEC.md`, upload assets via drag-and-drop, and launch a 1-click local web/3D preview server.

### 4. Deep Token & Context Governance
- **Native Persistent Sessions** (`chat` and `work` scopes isolated) maximize server-side prompt cache hits.
- **Two-Tier Incremental Delta Sync**: Keeps recent tail turns verbatim while automatically folding short acknowledgements and compressing older middle chatter only when budget requires it.
- **Pinned Context + `rules_hash` Hot Sync**: Pinned decisions stay alive across long sessions; prompt/memory/pin changes hot-sync with **0 extra tokens** on unchanged turns.
- **Engine Cost Guards**: On-demand heavy plugin pruning for Codex, Claude 5-minute cache expiry rotation, and auto-compaction for long sessions.

### 5. Built-in `hub-mcp` Server
Expose your live CodeCrew workspace at `http://127.0.0.1:<port>/mcp` with **7 strongly typed MCP tools** so external assistants (Claude Desktop, WorkBuddy, Cursor, etc.) can collaborate with your local crew:

| Tool | Purpose |
| --- | --- |
| `hub_list_channels` | List active project spaces and team members |
| `hub_read_messages` | Read recent discussion context from a project |
| `hub_post_message` | Post replies or status updates back into project chat |
| `hub_read_spec` | Read the project's living `.hub/SPEC.md` contract |
| `hub_update_spec` | Update `.hub/SPEC.md` after architecture or review changes |
| `hub_assign_task` | Create and dispatch an engineering task to a specialist |
| `hub_get_diff` | Inspect a task's isolated Git Worktree diff and gate status |

### 6. Silent Windows Desktop App & Bilingual UI (`EN / 中文`)
- Package into a single windowless Windows `.exe` via `pywebview` + PyInstaller (`CREATE_NO_WINDOW` across all backend subprocesses — zero flashing CMD windows).
- 1-click **English / Simplified Chinese (`EN / 中文`)**, **Simple / Pro**, and **Porcelain Light / Obsidian Dark** switching + **`Ctrl+K`** Command Palette.

---

## Quick Start (30 Seconds)

> **Try immediately with zero CLI setup**: Works out of the box with any **OpenAI-compatible API key** or the built-in offline **`mock`** engine. Connect `claude`, `codex`, or `agy` CLIs anytime to run on your existing subscriptions.

### Prerequisites
- Python `3.11+`, Node.js `18+`, Git
- *(Optional)* Copy [`.env.example`](./.env.example) to `.env` to configure `ACH_OPENAI_API_KEY`, custom CLI paths, or storage roots.

### Run Locally
```powershell
# 1) Start the FastAPI backend (http://127.0.0.1:8000)
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# 2) Start the React frontend in a second terminal (http://127.0.0.1:5173)
cd frontend
npm install
npm run dev
```

### Build Standalone Windows Desktop App (`.exe`)
```powershell
powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1
```

### Run Automated Regression Suite
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests/test_api.py -v
```

---

## Privacy & Security

- **100% Local-First**: SQLite databases, chat history, memories, uploads, and logs remain strictly inside your local `data/` directory (excluded via `.gitignore`).
- **Sandboxed File Boundaries**: Local file preview and upload endpoints enforce strict workspace/data allowlists.
- **Zero Hardcoded Secrets**: All keys and webhooks live strictly in local environment variables or your local DB.

## License

[MIT](./LICENSE)
