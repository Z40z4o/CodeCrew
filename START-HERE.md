# CodeCrew Windows x64 修订版

解压便携包后双击 CodeCrew.exe。请保留同目录的 _internal 文件夹。建议目录 D:\新\CodeCrew，不要在路径中使用 #。无需安装 Python 或 Node。桌面依赖系统 WebView2 和 .NET，项目协作需要 Git for Windows。真实模型另需相应 CLI 或 API。

先关闭旧版。默认复用 %LOCALAPPDATA%\CodeCrewFixed 中的数据和工作区。升级前建议备份该目录和外部仓库。启动日志在 data\desktop.log。超长仓库目录如遇磁盘未启用短文件名，请选较短的工作目录。

源码包可用 Start-CodeCrew.cmd 运行。Windows x64 前端离线重建命令（在 frontend 下）为 npm ci --offline --cache ./offline-cache --no-audit --no-fund，然后 npm run build。打包使用 build-desktop.ps1，需要在 backend\.venv 安装 requirements.txt 和 PyInstaller。离线缓存只覆盖前端依赖。

# CodeCrew 修复版使用说明

## Windows 并排试用

1. 退出旧版。把整个 CodeCrew-Fixed 文件夹解压到 D:\agy-projects，保留原来的 ai-company-hub 目录。
2. 双击 Start-CodeCrew.cmd。它先使用本目录的 Python 环境，找不到时尝试使用旧目录 backend\.venv 中的 Python。已包含前端生产构建，无需重装 Node。
3. 若提示缺少环境，准备 Python 3.11 或 3.12、较新的 Git for Windows 和 WebView2，再运行 Setup-CodeCrew.cmd。它会联网安装项目依赖到新目录的独立虚拟环境。安装成功后重新运行启动脚本。
4. 新目录使用独立数据库和工作区。首次看到示例项目属于正常情况。实际派发任务会使用你配置的 CLI 或 API。首次试用建议选 Mock 和空白 Git 项目。不要让两个进程同时管理同一个数据库或仓库。

## 旧数据

本包不含原数据库、密钥、聊天记录、虚拟环境及你的工作项目。需要沿用旧数据时，先退出两版，完整备份旧目录、外部仓库和所有工作树。将旧 data 目录复制到**尚未试用过的全新修复版目录**，保留原仓库路径不变。数据库记录的绝对路径仍指向旧项目，运行任务会实际改动这些路径。请先检查项目绑定。不要把新数据库反向覆盖旧版。

首次启动会按需补充 SQLite 表与字段。升级前尚未验收的任务缺少可信的候选提交，需要重新生成和验收。建议先在旧版收尾或另建托管任务。异常退出时未完成的任务会标记受阻，未确认的排队消息会在原频道显示核对提示，不自动重发。

## 工作方式

- 普通流程允许在上游待验收时用其固定提交提前开发。上游尚未批准或版本改变时，下游不能合并。若上游重新生成了不同提交，请新建下游任务，旧工作树不会被自动重置。托管流程要求上游先验收。
- 选择「仅验收」会保留分支。以后可在流程页合入已批准版本。托管任务的通用合并入口仅在托管完成后开放。验收前请核对候选提交和目标分支。门禁失败或工作树有额外改动时需重跑。已批准分支请保留到合并完成。
- 合并会在临时工作树中对集成版本重跑已配置的门禁。依赖请在命令中准备好，并把测试生成文件加入项目 .gitignore。没有配置门禁时不会自动推断测试命令。工作树只隔离 Git 文件，执行器和门禁仍在本机运行。Docker 与远程选项属于执行后的附加检查。
- 赛马必须选两位不同成员。两个候选从同一基线启动，胜出后另一条会保留文件并归档。今日用量以运行主机的本地日期统计，缓存读取占比不代表账单折扣。
- 无人值守前，在你自己的 Windows 和真实 CLI 版本上用测试仓库完成一次小任务。命令行工具和订阅登录状态由本机提供。

## 验证与开发

在 backend 目录运行 python -m pytest -q。未安装 pytest 时，python offline_tests.py 可执行本版函数测试及夹具，保留断言，不包含 pytest 插件和断言重写。

在项目根目录运行 python backend/desktop_app.py --check-server 可核验内嵌服务、首页和接口。使用 --check 另检查 pywebview 导入。两者均启动数据库，建议在独立目录执行。

tools/smoke_linux.py 适用于独立 Linux 验证环境，需要 Playwright 和 Chromium。可设置 SMOKE_BROWSER 指向 Chromium。它在临时目录模拟外部 CLI，启动真实后端，通过浏览器验收合并和赛马，再重启检查结果。不会调用真实模型。前端如需重建，在 frontend 目录执行 npm ci 和 npm run build。
