<div align="center">

# AI Company Hub

**一个本地优先、类飞书界面的多 AI 员工 ADE（智能体开发环境）桌面端——统一调度 Claude Code CLI、Codex CLI、Antigravity CLI、OpenAI 兼容 API 与外部 MCP 客户端。**

[English](./README.md) | **简体中文**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11+-3776AB.svg)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg)](https://fastapi.tiangolo.com/)
[![MCP](https://img.shields.io/badge/MCP-7%20Tools-7C3AED.svg)](#内置-hub-mcp-服务)

</div>

---

## 界面预览

### 多 AI 员工协同群聊工作台
在同一项目群里同时统筹 Claude、Codex (GPT) 与 Gemini 等不同模型角色：原生长会话保活、`@成员` 并行发言、单轮净 Token 与缓存命中率实时展示、关键决策置顶保活、消息内嵌任务验收卡片。

![AI Company Hub — 多 AI 员工群聊工作台](./docs/screenshots/chat-workspace.png)

### 工程任务看板 · Git Worktree 隔离 · 确定性质量门禁
每个代码任务都在独立 Git Worktree 分支上执行，支持 DAG 依赖自动接力、零 Token 的 L1/L2/L3 质量门禁、结构化交接包、`git merge-tree` 零污染冲突预检与一键合并主分支。

![AI Company Hub — 任务看板与质量门禁](./docs/screenshots/task-board-gates.png)

---

## 核心特性

### 1. 多引擎混合编排 & 群聊 / 私聊协同
- 按角色自由混搭 `claude_code`（Anthropic 官方 `claude` CLI，零配置侵入、不污染 `~/.claude`）、`codex` CLI、`antigravity` (`agy`) CLI、`openai_compat` API 以及离线 `mock` 引擎。
- 多项目讨论群并行 + 成员私聊、随时中途拉人/移出、自定义头像与角色设定、角色专属记忆与全局老板习惯记忆。
- `@成员` 精确并行点名、无 `@` 零 Token 职责路由或独立 Orchestrator 调度；发言中支持 **排队补发** 与 **打断重发**；报错支持语义归类与 **单角色重试 / 一键切换备用引擎重试**。

### 2. 深度 Token 成本与上下文治理
- **CLI 原生长会话**：原生接入 `codex exec resume` / `agy --resume`，`chat` 与 `work` 双作用域隔离，最大化命中服务端 Prompt Cache。
- **两级增量上下文压缩**：始终完整保留最近尾部消息；仅在增量超预算时，自动折叠中间短寒暄并将较早对话压缩为摘要行。
- **置顶消息长期保活**：置顶的关键规格与结论通过 `[Pinned Context]` 持续保活，不随窗口滚动丢失。
- **零浪费 `rules_hash` 热同步**：用复合指纹追踪 Prompt / 记忆 / 置顶变动，热会话仅在变更时补发差量，平时 0 额外 Token。
- **分引擎防爆账保护**：Codex 按需关闭重型桌面/Office 插件并优先嗅探工作区 `uploads/`；Claude 5 分钟缓存过期自动轮换；非 Claude 长会话加锁自动压缩。

### 3. 工程交付闭环
- **Git Worktree 隔离 & 可视化 DAG 执行流程图**：每个代码任务在独立分支/worktree 上执行，任务看板顶部提供按阶段连线的 DAG 流程图，一眼看清正在做什么、已完成什么、卡在哪里。
- **变更文件树 & 行级 Diff 批注打回**：完整捕获分支已提交改动与新建文件，按目录树折叠预览，点击任意行号挂批注并一键「带批注打回并自动续修」，精准把 `file:line` 反馈喂回原工作区会话。
- **零 Token 确定性质量门禁（L1/L2/L3）**：自动校验构建/类型/测试并生成结构化交接包，配合 `git merge-tree` 冲突预检与 DAG 依赖自动接力。
- **活契约与本地预览**：内置项目 `.hub/SPEC.md` 活规格编辑器、一键本地网页/3D 预览服，以及支持流式拖拽上传附件至 `uploads/`。

### 4. 总控助理托管模式（Chief of Staff）
- **一键拉群立项与 DAG 拆解**：给总控 Bot 一个高层目标（可在现有群或一键拉新群），自动拆解带依赖关系的工程 + 文档双交付 DAG。
- **三档自主度掌控介入深度**：支持 **步步汇报（Strict）**、**里程碑拍板（Balanced · 推荐）**、**全自动冲刺（Autonomous）**，运行中也可随时切换。
- **智能/手动强度上限 + 防失控熔断**：智能按任务复杂度分配思考强度并硬锁定 **强度上限（Ceiling）**，支持单任务连续打回后 **自动换将接力（Auto-Handoff）** 与 **净 Token 预算熔断**。
- **非阻塞选项拍板卡 + 偏好入记忆库**：独立并行任务照常推进，需要老板定夺时弹出推荐选项卡片，勾选「记住偏好」自动沉淀进长期记忆库。
- **中途改需求分诊 & 1 分钟高管简报**：支持运行中途插入新需求而不推翻已完成工作，完整透明记录总控的每一次派活/审改/打回/换将，并在交付时生成结构化高管简报落盘至 `.hub/MISSION-*-DIGEST.md`。

### 5. 内置 `hub-mcp` 服务
通过 `http://127.0.0.1:<port>/mcp` 暴露 **7 个强类型 MCP 工具**，让 WorkBuddy 等外部 MCP 客户端双向读写群聊、更新规格、审查 Diff 与派发任务：

| 工具名 | 能力说明 |
| --- | --- |
| `hub_list_channels` | 列出项目群与成员信息 |
| `hub_read_messages` | 读取指定群聊的最新上下文消息 |
| `hub_post_message` | 向群聊回传结论或进度消息 |
| `hub_read_spec` | 读取项目活契约 `.hub/SPEC.md` |
| `hub_update_spec` | 更新项目 `.hub/SPEC.md` |
| `hub_assign_task` | 向指定角色创建并派发工程任务 |
| `hub_get_diff` | 读取任务独立分支的 Git Diff 与门禁状态 |

### 6. 真·静默原生 Windows 桌面端 & 中英文界面一键切换
- 基于 `pywebview` (`edgechromium`) + PyInstaller 封装单文件无黑框 `.exe`，全链路子进程 `CREATE_NO_WINDOW` 防 CMD 弹窗、独立图标与单实例保护。
- 内置 **中 / 英文界面一键无缝切换（`EN / 中文`）**，支持自动识别系统语言并本地记忆，方便国内与海外开发者直接使用。

---

## 快速开始（30 秒跑通）

> **无需先装齐全部 CLI 即可体验**：仅配置任意 **OpenAI 兼容 API Key** 或直接使用内置 **离线 `mock` 引擎** 即可立即启动界面体验；如需走本机订阅额度，再按需登录 `codex` CLI 和/或 `agy` CLI 即可。

### 1. 环境准备
- Python `3.11+`、Node.js `18+`、Git
- *(可选)* 复制 [`.env.example`](./.env.example) 为 `.env`，按需配置 `ACH_OPENAI_API_KEY`、自定义 CLI 路径或存储目录（所有凭据仅从环境变量读取，绝不写入源码）。

### 2. 开发模式启动
```powershell
# 1) 启动后端（默认 http://127.0.0.1:8000）
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# 2) 新开终端启动前端（默认 http://127.0.0.1:5173）
cd frontend
npm install
npm run dev
```

### 3. 打包单文件 Windows 桌面应用（`.exe`）
```powershell
powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1
```
打包产物位于 `dist-exe\AI-Company-Hub.exe`，双击即用（默认端口 `18420`，本地数据存于 `data/`）。

### 4. 运行自动化测试
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests/test_api.py -v
```

---

## 隐私与安全说明

- 所有聊天记录、SQLite 数据库、角色记忆、附件与日志均仅保存在本地 `data/` 目录（已在 `.gitignore` 中排除）。
- 本地预览与上传接口严格限制在已授权的项目工作区、归档目录与数据目录内，拒绝越权路径访问。
- 开源仓库不包含任何个人 API Key、Token、Webhook、聊天记录或本机数据。

## License

[MIT](./LICENSE)
