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

## v1.1.0 · Windows x64

[下载桌面版 / Download for Windows](https://github.com/Z40z4o/CodeCrew/releases/latest)

- 在群聊或私聊中点「文件」或「文件夹」，也可以拖入文件或用 Ctrl+V 粘贴。普通文件只引用本机路径，截图作为图片附件发送，最大 5 MB。
- 全权推进自动复核常规里程碑。需要人工决策时点「去拍板」，展开摘要可查看原文。旧版待验收项可选「交给大管家复核」。
- 移除 Token 预算设置与预算暂停，保留用量统计、质量检查与轮次上限。服务商额度仍然适用。

- In project or direct chats, choose Files or Folder, drag in files or use Ctrl+V. Ordinary files are referenced by local path. Pasted screenshots are image attachments up to 5 MB.
- Autonomous mode reviews routine milestones. Open Review now for outstanding decisions and expand summaries for details.
- Token budget controls and pauses are gone. Usage statistics, quality checks, cycle limits and provider quotas still apply.

升级前请关闭旧版并备份数据。执行工具须有访问权限，能写入的成员可直接修改原件。模型服务可能收到路径和文件中读取的内容。

Close the previous version and back up your data before upgrading. Agents need access to the referenced path. Tools with write permission can edit originals. Paths and retrieved content may reach the model provider.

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

## WorkBuddy CN

### 中国大陆版 · Windows

1. 使用 v1.1.0 或更新版本，解压后打开 CodeCrew.exe。也可以按上文从源码运行。
2. 在同一 Windows 用户下安装并登录中国大陆版 WorkBuddy，完成首次启动。在 AI 团队中编辑成员，选择 **WorkBuddy CLI · 中国大陆**。大管家和执行成员需要分别配置。
3. 等待本机模型列表加载。可以选择跟随默认模型，或指定模型和推理强度。先私聊发送「只回复 OK」，确认可用后再派任务。真实调用可能消耗账号额度。
4. 若找不到安装目录，请将用户环境变量 `ACH_WORKBUDDY_HOME` 指向包含 WorkBuddy.exe 的文件夹，或在 `%USERPROFILE%\.workbuddy\codecrew-install.txt` 中写入该文件夹的完整路径，重启 CodeCrew。

已在 WorkBuddy 5.13.2 上验证模型发现。六档参数为 `minimal`、`low`、`medium`、`high`、`xhigh`、`max`。实际模型、强度和登录权限取决于本机 CLI 与账号。当前仅支持文本。模拟派单已通过，真实会员请求尚未验证。

### Windows setup

Open CodeCrew.exe from v1.1.0 or later, or run from source. Install and sign in to WorkBuddy China under the same Windows user. Open AI Team, choose **WorkBuddy CLI · 中国大陆** for each participating agent and manager, and select a model or follow the local default. Try a short direct message before assigning work. Live calls may consume account credits.

For a custom installation, set `ACH_WORKBUDDY_HOME` to the directory containing WorkBuddy.exe and restart CodeCrew. Model discovery was tested with WorkBuddy 5.13.2. The CLI accepts six effort levels listed above. Availability depends on the account and model. This integration supports text only. Dispatch was tested with a simulated CLI, without a paid account.
