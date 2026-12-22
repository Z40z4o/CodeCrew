# AI Company Hub

一个本地优先、类飞书界面的 **多 AI 员工虚拟公司协作工作台**。  
通过统一调度本机 **Codex CLI (`codex`)**、**Antigravity CLI (`agy`)**、**OpenAI 兼容 API** 以及 **MCP 客户端（如 WorkBuddy）**，让你在同一个群聊/私聊桌面应用里统筹多个不同模型的 AI 角色协同讨论、派发工程任务、隔离开发与代码验收。

## 核心特性

- **多群并行 & 角色私聊**：支持项目讨论群、随时中途拉人/移出、自定义头像/角色设定、角色专属记忆与全局老板习惯记忆。
- **多引擎混合编排**：
  - 支持 `codex` CLI、`antigravity` (`agy`) CLI、`openai_compat` API、`mock`（离线测试）按角色自由混搭。
  - 支持 `@成员` 精确点名、多成员并行回复、无 `@` 零 Token 职责路由或独立 Orchestrator 模型调度。
  - 发言中支持 **排队补发** 与 **打断重发**，报错支持语义归类与 **单角色重试 / 一键切换备用引擎重试**。
- **深度 Token 成本与上下文治理**：
  - CLI 原生长会话（`--resume` / `exec resume`）+ 群聊增量差量同步，`chat` 与 `work` 双作用域隔离。
  - 增量超预算时自动 **保留近期尾部完整 + 压缩中间闲聊并折叠短寒暄**；置顶消息长期保活。
  - 角色 Prompt / 记忆 / 置顶变更通过复合指纹 `rules_hash` 自动热同步，平时零额外 Token。
  - Codex 按需关闭重型桌面/Office 插件并优先嗅探工作区 `uploads/`；Claude 5 分钟缓存过期自动轮换；AGY 非 Claude 长会话加锁自动压缩。
- **工程交付闭环**：
  - Git Worktree 分支隔离开发 + 持续自主迭代模式 + 零 Token 确定性质量门禁（L1/L2/L3）+ `git merge-tree` 零污染冲突预检 + DAG 依赖自动接力。
  - 项目活契约 `.hub/SPEC.md`、一键本地网页/3D 预览服（Vite / 独立静态服）、拖拽流式上传文件到 `uploads/`。
- **内置 `hub-mcp` 服务（`/mcp`）**：
  - 提供 7 个强类型 MCP 工具（`hub_assign_task`、`hub_read_spec`、`hub_update_spec`、`hub_get_diff`、`hub_list_channels`、`hub_read_messages`、`hub_post_message`），支持 WorkBuddy 等外部 MCP 客户端双向读写群聊。
- **真·原生 Windows 桌面封装**：基于 `pywebview` + PyInstaller 打包单文件无黑框 `.exe`（全链路 `CREATE_NO_WINDOW` 防 CMD 弹窗、独立图标与单实例保护）。

## 技术栈

- **Backend**: Python 3.11+ · FastAPI · SQLite (WAL) · WebSockets · Uvicorn
- **Frontend**: React 19 · TypeScript · Vite · Tailwind CSS · Lucide Icons
- **Desktop**: PyWebView (`edgechromium`) · PyInstaller

## 快速开始

### 1. 环境准备
- Python `3.11+`、Node.js `18+`、Git
- 按需安装并登录本机 CLI：
  - `codex` CLI（OpenAI Codex）
  - `agy` CLI（Antigravity CLI）
- 如需自定义路径或使用 OpenAI 兼容 API，可复制 `.env.example` 为 `.env` 或设置系统环境变量（所有凭据均仅从环境变量读取，不落盘进源码）。

### 2. 开发模式运行
```powershell
# 1) 启动后端（默认 http://127.0.0.1:8000）
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# 2) 启动前端（另一个终端，默认 http://127.0.0.1:5173）
cd frontend
npm install
npm run dev
```

### 3. 打包单文件桌面应用（Windows）
```powershell
powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1
```
打包产物位于 `dist-exe\AI-Company-Hub.exe`，双击即可运行（默认端口 `18420`，数据存储在本地 `data/` 目录）。

### 4. 运行自动化测试
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests/test_api.py -v
```

## 隐私与安全说明

- 所有聊天记录、角色记忆、附件、日志均仅保存在本地 `data/` 目录（已在 `.gitignore` 中排除）。
- 本地文件预览接口严格限制在已授权的项目工作区、归档目录与数据目录内，拒绝越权路径访问。
- 开源仓库不包含任何个人 API Key、Token、Webhook、聊天记录或本机数据。

## License

[MIT](./LICENSE)
