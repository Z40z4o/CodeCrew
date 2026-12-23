<div align="center">

# CodeCrew

### 面向 Claude Code / Codex / Gemini 的本地多 Agent 研发团队与大管家托管工作台

**无需重复买高价 API，直接复用你本机已登录的 `claude` / `codex` / `agy` CLI 订阅额度——在一个清爽的桌面工作室里，用专属「大管家（Manager Bot）」自动拆任务、开独立 Git Worktree 写代码、双引擎赛马、行级 Diff 批注打回、狂省 70%+ 上下文 Token，并内置 MCP 双向桥接。**

[English](./README.md) | **简体中文**

[![License: MIT](https://img.shields.io/badge/License-MIT-0D9488.svg)](./LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11+-3776AB.svg)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg)](https://fastapi.tiangolo.com/)
[![MCP](https://img.shields.io/badge/MCP-7%20Tools-7C3AED.svg)](#内置-hub-mcp-服务)
[![零 API 溢价](https://img.shields.io/badge/成本-零%20API%20溢价-E15A39.svg)](#为什么选择-codecrew)

</div>

---

> **一句话总结**：别再开 5 个黑框终端来回复制粘贴上下文了。**CodeCrew** 为普通用户和硬核开发者同时打造（支持 **简洁 / 专业** 双模式与 **瓷白精工 / 曜石深空** 双主题）：把你的大目标用大白话交给「大管家」，剩下的 DAG 拆解、隔离分支开发、质量门禁、行级代码审查与 1 分钟高管简报全部在本地自动跑完，只在关键节点请你拍板。

---

## 界面预览

### 1. Bento 首页工作台 & 跨项目拍板收件箱
用大白话直接下发目标、一键套用常见场景模板、实时查看今日额度与缓存命中脉搏，并把所有项目的待拍板决策集中在一个收件箱里一键推进。

![CodeCrew — 首页工作台](./docs/screenshots/codecrew-home.png)

### 2. 实时执行流程图（DAG）· 双引擎赛马 · 行级 Diff 批注打回
按阶段可视化展示任务依赖与实时状态，支持一键发起 **双引擎赛马（Race Mode）** 对比两套隔离分支实现，支持按文件折叠并点击任意文件或代码行挂批注，一键打回原工作区自动续修。

![CodeCrew — 执行流程图与行级 Diff 审查](./docs/screenshots/codecrew-flow.png)

### 3. 专属大管家（Manager Bot）· 分阶段 Prompt 自由定制
支持创建多位可复用大管家（研发交付总控 / 架构守门员 / MVP 冲刺官），自由绑定直属执行团队与防烧钱护栏；**内置固定模板 + 支持人为改写**「任务拆解（Plan）」「审查打回（Review）」「中途改需求（Pivot）」三阶段 Prompt，支持一键恢复默认且受后端 JSON 契约保护不怕改坏。

![CodeCrew — 大管家配置与分阶段 Prompt 定制](./docs/screenshots/codecrew-manager.png)

---

## 为什么选择 CodeCrew？

| 传统多终端 CLI / 单 Agent IDE 的痛点 | **CodeCrew** 的解法 |
| --- | --- |
| **多模型各自为战**：Claude、Codex、Gemini 互看不到决策与审查意见 | **统一团队空间 + `.hub/SPEC.md` 活契约**：按角色自由混搭 `claude_code`、`codex`、`antigravity (agy)` 与 OpenAI 兼容 API |
| **上下文爆炸狂烧额度**：每轮重发全量历史打爆 Prompt Cache 与速率限制 | **原生 `--resume` 长会话 + 两级增量压缩 + `rules_hash` 差量热同步**：保活缓存命中，常态轮次 0 额外规则开销 |
| **并发改代码把主分支改炸** | **独立 Git Worktree 隔离 + `git merge-tree` 无污染冲突预检**：验收通过再一键合入主干 |
| **每步都要人工盯盘催活** | **大管家全自动托管**：三档参与度（每步确认 / 关键拍板 / 全权推进）、自动打回重修、超限自动换将接力与非阻塞拍板卡 |
| **大众看不懂极客工具，开发者嫌傻瓜工具不够用** | **简洁 / 专业模式一键切换**：默认大白话零门槛；切到专业模式直出分支、单条模型/深度覆盖与质量门禁 |

---

## 系统架构

```mermaid
flowchart LR
    U["老板 / 开发者（桌面端或浏览器）"] --> UI["CodeCrew React 19 + Tailwind 工作台"]
    UI <-->|"HTTP + WebSocket"| API["FastAPI 编排引擎 + SQLite (WAL)"]
    MCP["外部 MCP 客户端（Claude Desktop / WorkBuddy）"] <-->|"/mcp (7 Tools)"| API
    API --> COS["大管家总控引擎（支持自定义 Plan / Review / Pivot Prompt）"]
    API --> CTX["上下文治理引擎：原生长会话 + 两级增量压缩 + rules_hash"]
    COS & CTX --> R1["Claude Code CLI (claude --resume)"]
    COS & CTX --> R2["Codex CLI (codex exec resume)"]
    COS & CTX --> R3["Antigravity / Gemini CLI (agy --resume)"]
    COS & CTX --> R4["OpenAI 兼容 API / 离线 Mock"]
    R1 & R2 & R3 --> WT["独立 Git Worktree + L1/L2/L3 质量门禁 + 行级 Diff 批注"]
```

---

## 核心特性

### 1. 多引擎混合编排 & 群聊 / 私聊协同
- 按角色自由混搭 `claude_code`（零 `~/.claude` Hook 污染）、`codex` CLI、`antigravity`（`agy`）CLI、`openai_compat` API 与离线 `mock` 引擎。
- 多项目空间并行 + 成员 1v1 私聊、`@成员` 并行点名、无 `@` 零 Token 职责路由、生成中 **排队补发 / 打断插话**、CLI 报错语义归类与 **单条重试 / 一键切换备用引擎重试**。

### 2. 专属大管家（Manager Bot）与全自动托管
- **可复用大管家实体**：内置 3 套管理风格预设，支持绑定固定下属团队、默认项目空间、参与度、思考深度上限、单任务打回上限、超限自动换人接力与净 Token 预算熔断。
- **内置固定 + 支持人为改写的分阶段 Prompt**：大管家自带经过验证的固定人设与 **任务拆解（Plan）/ 审查打回（Review）/ 中途改需求（Pivot）** Prompt；随时可在配置抽屉按阶段修改或一键「恢复默认」，团队名单/SPEC/记忆/严格 JSON 格式由后端兜底拼接，不会改坏解析。
- **中途改需求分诊 & 1 分钟高管简报**：执行途中随时追加/微调需求而不推翻已完成任务，全流程透明时间线记录并自动落盘 `.hub/MISSION-*-DIGEST.md`。

### 3. 工程交付闭环
- **可视化 DAG 流程图 & 双引擎赛马（Race Mode）**：一键同时派两位不同引擎/模型在各自隔离分支实现同一需求，对比 Diff 择优合并。
- **文件级 + 行级 Diff 批注打回**：按文件折叠查看完整改动，点文件头或任意代码行写批注，一键「带批注打回」精准反馈 `file:line` 给原工作区自动续修。
- **零 Token 确定性质量门禁（L1/L2/L3）& 一键本地预览**：每次交付自动跑构建/测试门禁，内置 `.hub/SPEC.md` 活规格编辑器、拖拽上传附件与本地 Web/3D 预览服。

### 4. 深度 Token 成本与上下文治理
- **原生长会话双作用域隔离**（`chat` / `work`），最大化复用服务端 Prompt Cache。
- **两级增量压缩 + 置顶共识保活 + `rules_hash` 差量热同步**：尾部消息原样保留，仅在超预算时压缩中间闲聊；Prompt/记忆/置顶不变时热会话零冗余开销。
- **分引擎防爆账保护**：Codex 按需裁剪重型桌面插件、Claude 5 分钟缓存过期自动轮换、长会话自动压缩。

### 5. 内置 `hub-mcp` 服务
通过 `http://127.0.0.1:<port>/mcp` 暴露 **7 个强类型 MCP 工具**，支持 WorkBuddy、Claude Desktop 等外部 MCP 客户端双向协同：

| 工具名 | 能力说明 |
| --- | --- |
| `hub_list_channels` | 列出活跃项目空间与成员 |
| `hub_read_messages` | 读取项目最新讨论上下文 |
| `hub_post_message` | 向项目协作室回传消息与结论 |
| `hub_read_spec` | 读取项目活契约 `.hub/SPEC.md` |
| `hub_update_spec` | 更新项目 `.hub/SPEC.md` |
| `hub_assign_task` | 创建并派发工程落地任务 |
| `hub_get_diff` | 读取独立分支 Git Diff 与门禁状态 |

### 6. 真·静默 Windows 桌面端 & 中英双语 / 双主题
- 基于 `pywebview` + PyInstaller 封装单文件无黑框 `.exe`（全链路 `CREATE_NO_WINDOW`，零 CMD 闪屏）。
- 一键切换 **中文 / English**、**简洁 / 专业模式**、**瓷白浅色 / 曜石深色**，配合 **`Ctrl+K`** 全局指令面板秒切任意功能。

---

## 快速开始（30 秒跑通）

> **无需先装齐 CLI 即可体验**：配置任意 **OpenAI 兼容 API Key** 或直接使用内置 **离线 `mock` 引擎** 即可启动体验；需要复用本机订阅额度时，按需安装登录 `claude` / `codex` / `agy` CLI 即可。

### 1. 环境准备
- Python `3.11+`、Node.js `18+`、Git
- *(可选)* 复制 [`.env.example`](./.env.example) 为 `.env`，按需配置 `ACH_OPENAI_API_KEY`、自定义 CLI 路径或存储目录。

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

### 4. 运行自动化回归测试
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests/test_api.py -v
```

---

## 隐私与安全说明

- **100% 本地数据**：SQLite 数据库、聊天记录、角色记忆、附件与日志均仅保存在本地 `data/` 目录（已在 `.gitignore` 中排除）。
- **严格沙箱边界**：本地预览与上传接口严格限制在授权工作区与数据目录内，拒绝路径越权。
- **零硬编码敏感信息**：开源仓库不含任何个人 API Key、Token、Webhook 或私人聊天记录。

## License

[MIT](./LICENSE)
