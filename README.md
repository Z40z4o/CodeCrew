<div align="center">

# AI Company Hub

**A local-first, Feishu-style desktop ADE (Agentic Development Environment) to orchestrate multiple AI agents — Claude Code CLI, Codex CLI, Antigravity CLI, OpenAI-compatible APIs, and external MCP clients — in one unified engineering workspace.**

**English** | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11+-3776AB.svg)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg)](https://fastapi.tiangolo.com/)
[![MCP](https://img.shields.io/badge/MCP-7%20Tools-7C3AED.svg)](#built-in-hub-mcp-server)

</div>

---

## Preview

### Multi-Agent Collaboration Workspace
Orchestrate Claude, Codex (GPT), and Gemini side by side with persistent CLI sessions, `@mention` parallel replies, live cache-hit token telemetry, pinned contracts, and inline task acceptance cards.

![AI Company Hub — Multi-Agent Chat Workspace](./docs/screenshots/chat-workspace-en.png)

### Engineering Task Board · DAG Flowchart · Line-Level Diff Review
Every code task runs in an isolated Git Worktree branch with a visual **DAG Execution Flowchart**, zero-token L1/L2 quality gates, a **Changed Files Tree + Line-Level Diff Reviewer** (click any line number to attach review comments and auto-fix in the original worktree), `git merge-tree` conflict pre-checks, and one-click merge approval.

![AI Company Hub — Task Board & Quality Gates](./docs/screenshots/task-board-gates-en.png)

### Chief of Staff Mode · Autonomous Supervision & Non-Blocking Checkpoints
Delegate a high-level goal to a Chief of Staff bot with **3 autonomy tiers**, **effort ceilings**, **auto-handoff on repeated rejections**, **mid-flight pivots**, **option-based human checkpoints** with preference memory capture, and a **1-Minute Executive Digest**.

![AI Company Hub — Chief of Staff Mission Control](./docs/screenshots/chief-of-staff-en.png)

---

## Why AI Company Hub?

Running multiple AI coding CLIs in separate terminal tabs breaks collaboration and burns tokens fast:
- **Context fragmentation**: Agents cannot see each other's decisions, specs, or review notes.
- **Runaway token cost**: Naively re-sending full chat history on every turn destroys prompt cache hits and blows rate limits.
- **Dirty working trees**: Letting multiple agents edit the same branch in parallel causes constant merge conflicts.

**AI Company Hub** turns your local machine into a structured virtual engineering team where every model plays to its strength (e.g., Architect / Full-Stack Engineer / Code Reviewer) under strict token and Git hygiene.

---

## Architecture

```mermaid
flowchart LR
    U["Boss / User (PyWebView Desktop or Browser)"] --> UI["React 19 + Vite UI"]
    UI <-->|"HTTP + WebSocket"| API["FastAPI Orchestrator & SQLite (WAL)"]
    MCP["External MCP Clients (e.g. WorkBuddy)"] <-->|"/mcp (7 Tools)"| API
    API --> CTX["Context Engine: Two-Tier Delta Sync + rules_hash + Pinned Context"]
    CTX --> R1["Claude Code CLI (claude --resume)"]
    CTX --> R2["Codex CLI (exec resume)"]
    CTX --> R3["Antigravity CLI (agy --resume)"]
    CTX --> R4["OpenAI-Compatible API / Offline Mock"]
    R1 & R2 & R3 --> WT["Isolated Git Worktrees + L1/L2 Gates + Line-Level Diff Review"]
```

---

## Key Features

### 1. Multi-Engine Orchestration & Group/DM Collaboration
- Mix `claude_code` (Anthropic Claude Code CLI — non-intrusive, zero `~/.claude` hook pollution), `codex` CLI, `antigravity` (`agy`) CLI, `openai_compat` API, and offline `mock` engines freely per agent role.
- Multi-channel project groups + 1-on-1 DMs, mid-conversation invite/remove, custom avatars, role prompts, per-agent memories, and global user preferences.
- `@mention` parallel dispatch, zero-token duty routing (or dedicated Orchestrator routing), mid-stream **Queue Follow-up** & **Interrupt/Resend**, and semantic error recovery with **Retry / Switch Fallback Engine**.

### 2. Deep Token & Context Governance
- **Native Persistent CLI Sessions**: Uses CLI-native resume (`codex exec resume` / `agy --resume`) with separate `chat` and `work` scopes so agents stay hot and retain server-side prompt cache hits.
- **Two-Tier Incremental Delta Sync**: Always preserves the newest tail messages verbatim; when incremental deltas exceed budget, automatically folds short acknowledgements and compresses older middle chatter.
- **Pinned Message Persistence**: Pinned decisions stay injected via `[Pinned Context]` across long sessions without re-explaining.
- **Zero-Overhead `rules_hash` Hot Sync**: Tracks prompt, memory, and pinned-message fingerprints; hot sessions re-inject rule deltas **only when changed** (0 extra tokens on normal turns).
- **Engine-Specific Cost Guards**: On-demand pruning of heavy desktop plugins for Codex, Claude 5-minute cache expiry session rotation, and worker-locked auto-compaction for long non-Claude sessions.

### 3. Closed-Loop Engineering Delivery
- **Git Worktree Isolation & Visual DAG Flowchart**: Each task executes on its own branch/worktree, visualized in a stage-by-stage DAG pipeline graph showing what is Done, Running, In Review, or Blocked at a glance.
- **File Tree & Line-Level Diff Comment-to-Fix**: Inspect complete branch + untracked diffs in a collapsible changed-files tree, click any code line to add anchored review comments, and click **Reject & Auto-Fix** to feed exact `file:line` feedback straight back to the agent's worktree session.
- **Deterministic Quality Gates (L1/L2/L3)**: Zero-token build/lint/test checks with structured handoff packets (`changed_files`, `verification`, `risks`, `next_action`).
- **Conflict-Free Merge Pre-Check**: Uses `git merge-tree` to detect conflicts before touching your main working tree, plus DAG dependency auto-chaining and autonomous multi-iteration mode.
- **Living `.hub/SPEC.md` & Local Preview Server**: Built-in project spec editor, one-click local web/3D preview server, and streaming drag-and-drop uploads to `uploads/`.

### 4. Chief of Staff Mode (Autonomous Mission Supervision)
- **One-Click Delegation & Channel Spin-Up**: Hand a high-level goal to any chosen Chief agent (inside an existing channel or by spinning up a fresh project channel automatically).
- **3 Autonomy Tiers**: Choose **Strict** (approve plan & every milestone), **Balanced** (auto-plan, execute, review, reject/fix; escalate only human checkpoints & final merge), or **Autonomous** (sprint end-to-end to Executive Digest).
- **Smart Effort Policy & Circuit Breakers**: Auto-select per-task reasoning effort under a hard **Effort Ceiling** (or lock manual fixed effort), cap rejections per task with **Auto-Handoff** to another coding agent, and enforce a net **Token Budget** circuit breaker.
- **Non-Blocking Human Checkpoints & Preference Memory**: Approve, reject, or choose among structured option cards while independent parallel tasks keep running — check **"Remember preference"** to persist decisions directly into long-term Memory.
- **Mid-Flight Pivots & 1-Minute Executive Digest**: Inject new requirements mid-run without discarding completed tasks, inspect every Chief delegation/review action in a transparent timeline, and receive a Markdown Executive Digest saved to `.hub/MISSION-*-DIGEST.md`.

### 5. Built-in `hub-mcp` Server
Expose your live virtual company workspace at `http://127.0.0.1:<port>/mcp` with **7 strongly typed MCP tools** so external MCP-capable assistants (such as WorkBuddy or Claude Desktop) can read channels, post updates, edit specs, inspect diffs, and assign tasks:

| Tool | Purpose |
| --- | --- |
| `hub_list_channels` | List active project channels and members |
| `hub_read_messages` | Read recent discussion context from a channel |
| `hub_post_message` | Post replies or status updates back into group chat |
| `hub_read_spec` | Read the channel's living `.hub/SPEC.md` contract |
| `hub_update_spec` | Update `.hub/SPEC.md` after architecture or review changes |
| `hub_assign_task` | Create and dispatch an engineering task to an agent |
| `hub_get_diff` | Inspect a task's isolated Git Worktree diff and gate status |

### 6. True Silent Windows Desktop App & Bilingual UI (`EN / 中文`)
- Packaged with `pywebview` (`edgechromium`) + PyInstaller into a single windowless `.exe` (`CREATE_NO_WINDOW` across every backend subprocess — zero flashing CMD windows, custom icon, single-instance lock).
- Built-in **1-click English / Simplified Chinese (`EN / 中文`) UI switcher** in the navigation rail and Settings, with automatic browser locale detection and `localStorage` persistence.

---

## Quick Start (30 Seconds to First Run)

> **No special CLI required to try it out**: Works immediately with any **OpenAI-compatible API key** or the built-in **offline `mock` engine**; add `codex` CLI and/or `agy` CLI whenever you want native subscription-backed coding agents.

### Prerequisites
- Python `3.11+`, Node.js `18+`, Git
- *(Optional)* Copy [`.env.example`](./.env.example) to `.env` to configure `ACH_OPENAI_API_KEY`, custom CLI paths, or storage roots. All credentials are read strictly from environment variables.

### Run in Development Mode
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
Output binary: `dist-exe\AI-Company-Hub.exe` (default port `18420`, local SQLite data stored in `data/`).

### Run Automated Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests/test_api.py -v
```

---

## Privacy & Security

- **100% Local Data**: Chat history, SQLite databases, agent memories, uploads, and logs stay strictly inside local `data/` (excluded via `.gitignore`).
- **Sandboxed File Access**: Local file preview and upload endpoints enforce strict path allowlists limited to authorized workspaces and data directories.
- **Zero Hardcoded Secrets**: No API keys, tokens, webhooks, or personal data exist anywhere in the repository.

## License

[MIT](./LICENSE)
