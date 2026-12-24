# CodeCrew

**[仅限非商业使用](LICENSE)** · 商业使用须事先取得书面授权。此前发布的 v1.0.0 仍沿用原 MIT 许可。

[下载桌面版 / Download for Windows](https://github.com/Z40z4o/CodeCrew/releases/latest) · [更新记录](CHANGELOG.md)

**v1.1.0** · [大陆版 WorkBuddy CLI 设置](START-HERE.md#workbuddy-cn) · 本地文件与文件夹引用 · 自动复核

[English](README.md) · **简体中文** · [快速开始](START-HERE.md) · [版本发布](https://github.com/Z40z4o/CodeCrew/releases)

**让 AI 团队分工写代码、修订文档、核对数据，交叉复核结果。**

CodeCrew 是一款本地优先的桌面编程工作台，支持 Claude Code、Codex、Antigravity 和中国大陆版 WorkBuddy。你可以让 Claude Code 拆解需求、Codex 编写代码，再交给 Antigravity 审查。也可以把同一需求交给两位成员，各自在独立的 Git 工作树里实现，逐行比较改动后再验收。

支持中英文界面、简洁与专业模式、OpenAI 兼容接口及 MCP。想先试试流程，可以把参与成员的引擎设为 **Mock**，无需模型账号。

## 界面预览

### 1. Bento 首页工作台 & 跨项目拍板收件箱
用大白话直接下发目标、一键套用常见场景模板、实时查看今日用量与缓存命中率，并把所有项目的待拍板决策集中在一个收件箱里一键推进。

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
    U["老板 / 开发者（桌面端或浏览器）"] --> UI["CodeCrew React 18 + Tailwind 工作台"]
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
- **可复用大管家实体**：内置 3 套管理风格预设，支持绑定固定下属团队、默认项目空间、参与度、思考深度上限、单任务打回上限、超限自动换人接力。
- **内置固定 + 支持人为改写的分阶段 Prompt**：大管家自带经过验证的固定人设与 **任务拆解（Plan）/ 审查打回（Review）/ 中途改需求（Pivot）** Prompt；随时可在配置抽屉按阶段修改或一键「恢复默认」，团队名单/SPEC/记忆/严格 JSON 格式由后端兜底拼接，不会改坏解析。
- **中途改需求分诊 & 1 分钟高管简报**：执行途中随时追加/微调需求而不推翻已完成任务，全流程透明时间线记录并自动落盘 `.hub/MISSION-*-DIGEST.md`。

### 3. 工程交付闭环
- **可视化 DAG 流程图 & 双引擎赛马（Race Mode）**：一键同时派两位不同引擎/模型在各自隔离分支实现同一需求，对比 Diff 择优合并。
- **文件级 + 行级 Diff 批注打回**：按文件折叠查看完整改动，点文件头或任意代码行写批注，一键「带批注打回」精准反馈 `file:line` 给原工作区自动续修。
- **零 Token 确定性质量门禁（L1/L2/L3）& 一键本地预览**：每次交付自动跑构建/测试门禁，内置 `.hub/SPEC.md` 活规格编辑器、引用本地文件和文件夹与本地 Web/3D 预览服。

### 4. 深度 Token 成本与上下文治理
- **原生长会话双作用域隔离**（`chat` / `work`），最大化复用服务端 Prompt Cache。
- **两级增量压缩 + 置顶共识保活 + `rules_hash` 差量热同步**：尾部消息原样保留，仅在上下文接近上限时压缩中间闲聊；Prompt/记忆/置顶不变时热会话零冗余开销。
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
- Windows 桌面窗口通过 WebView2 显示界面，无需打开默认浏览器。
- 一键切换 **中文 / English**、**简洁 / 专业模式**、**瓷白浅色 / 曜石深色**，配合 **`Ctrl+K`** 全局指令面板秒切任意功能。

---

## 启动与构建

拿到单文件版 `CodeCrew.exe` 后，可单独复制到桌面启动。GitHub 的 **Code → Download ZIP** 下载的是源码。打包脚本默认生成单文件版。选择 `-Mode OneDir` 生成文件夹版时，需保留同级 `_internal` 目录。

从源码运行请先准备 Python 3.11+、Node.js、Git 和 WebView2，依次运行 `Setup-CodeCrew.cmd` 和 `Start-CodeCrew.cmd`。详见[双语指南](START-HERE.md)。

## 数据与权限

桌面版数据默认位于 `%LOCALAPPDATA%\CodeCrewFixed\data`。接入外部模型后，相关提示词和代码可能发送给服务商。工作树隔离文件改动，智能体和测试命令仍能在本机执行。请先用测试仓库熟悉流程。

## 使用许可

[CodeCrew 非商业使用许可证 1.0](LICENSE)

## 桌面对话与自动推进

在群聊或私聊中点「文件」或「文件夹」引用本机路径。成员能否打开原件取决于本机权限和所用工具。粘贴截图仍会添加图片。全权推进由大管家复核普通里程碑，异常时点「去拍板」。Token 统计仅供查看，不再触发暂停。
