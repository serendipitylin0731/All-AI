# AllAI

独立的 GPT 工作台。聊天和工作始终使用 GPT；DeepSeek、Kimi、豆包以及其他网站的 API 保存在工具库，供 GPT 按需调用。支持 Windows、Linux、手机浏览器 / PWA 和 VS Code，界面采用简洁的对话布局。

参考 [Nexus](https://github.com/Galuisss/Nexus) 的原生协议与功能设计，核对提交为 [608de984](https://github.com/Galuisss/Nexus/commit/608de9841995efa9674e75ccc608b35f258e2884)（2026-11-26）。本项目在独立空目录编写，没有修改或依赖 Nexus 源码。

![桌面界面](docs/screenshots/desktop.png)

## 运行

界面嵌入 Go 可执行文件，不需要 Node、Python 或 Electron。GPT 使用执行设备上已安装并登录的 Codex CLI；本次验证版本为 `codex-cli 0.172.0`。

Windows 10 1809+ / Windows 11：解压 `dist/allai-windows-amd64.zip`，双击 `allai.exe`，或运行：

```powershell
.\allai.exe serve --open
```

Linux / WSL：

```bash
./dist/allai serve --open
```

默认服务地址为 `http://localhost:18888`。启动输出中的连接地址包含首次认证密钥；登录后清除 URL 中的密钥，使用 HttpOnly Cookie。数据目录可单独指定：

```bash
allai serve --data-dir ~/.config/allai --listen 127.0.0.1:18888
```

关闭界面不会停止共享 Codex daemon 中的任务。Ctrl+C 停止 AllAI 服务时，会关闭所管理的交互终端和操作浏览器。GPT 调用本机 API / 浏览器工具时需要 AllAI 服务保持运行。

## GPT 界面

模型版本与思考强度直接在输入框下方的下拉框选择，立即应用；切换不打开设置页，也不清空草稿。版本和可用思考档位来自执行设备的原生模型目录，支持手动填写版本 ID。

Fast / Ultrafast 根据版本能力显示，Ultra 为独立选项。Ultra 开启时思考强度显示 Auto，关闭后恢复普通强度。切换版本会恢复该版本保存的兼容选项。齿轮只放摘要、Plan、文件权限、审批和原生高级参数。

原生设置通过 `thread/settings/update` 应用。执行中尝试 `turn/settings/update`；原生运行时不支持即时切换时用于下一回合。新会话继承执行设备配置，不修改用户的 Codex 全局设置。

保留原生账户、额度、历史、继续执行、steer、停止、审批、MCP、Skills、Goal、后台任务、压缩、review、分叉、归档、消息编辑重跑和 JSON-RPC 入口。常用命令有 `/model`、`/effort high`、`/fast`、`/ultra`、`/plan`、`/goal`、`/compact`、`/ps`。

## API 工具库

工具在配置和能力层分为三类，主对话始终使用 GPT：

| 类型 | 配置重点 | GPT 使用方式 |
| --- | --- | --- |
| 模型 API | 服务商、模型版本、推理参数、模型输入输出 | 调用外部模型完成子任务，再由 GPT 使用结果 |
| 网站 / 业务 API | 接口用途、HTTP 方法、路径、参数和认证 | 查询数据或执行已配置的业务接口 |
| 登录网站操作 | 网站地址、登录状态和账号凭据 | 通过浏览器读取页面、点击、填写和提交 |

前两类共用加密凭据、请求执行和超时机制；登录网站操作使用独立浏览器工具，Cookie 与 API Key 分开保存。

打开「工具 → API」，添加或编辑服务：

1. 保存名称、用途、Base URL 和认证信息。支持 Bearer、自定义认证请求头、查询参数 / 请求体 Key、Basic 或无需认证；额外请求头也加密保存。
2. 在「管理接口」保存接口名称、用途、HTTP 方法、路径和参数说明。支持 GET、POST、PUT、PATCH、DELETE、HEAD，JSON 或表单请求体，查询参数、`/items/{id}` 路径参数及默认参数。
3. 使用「测试接口」核对返回结果，再启用「允许 GPT 调用已保存的接口」。

新建的 GPT 会话自动获得 `allai_api_list`、`allai_api_call`。GPT 读取启用的服务和接口，按任务选择能力，AllAI 在主机附加认证并执行请求，将结果交回 GPT。主对话始终由 GPT 继续完成；API Key 不进入模型上下文。

DeepSeek、Kimi、豆包和 OpenAI 兼容服务有模型调用与模型目录接口模板，可读取全部账户可用版本或手动维护模型 ID。模型调用模板使用非流式 `/chat/completions`；Responses、图片、嵌入、视频任务及其他网站接口可自行添加准确的 JSON 接口和参数说明。默认地址可按区域、套餐和网关修改。

| 服务 | 默认 Base URL |
| --- | --- |
| OpenAI API | `https://api.openai.com/v1` |
| DeepSeek | `https://api.deepseek.com/v1` |
| Kimi / Moonshot 中国区 | `https://api.moonshot.cn/v1` |
| 豆包 / 火山方舟按量服务 | `https://ark.cn-beijing.volces.com/api/v3` |

工具库动态读取配置，修改接口或停用服务立即影响后续调用，无需重建会话。单次 HTTP 结果上限 2 MiB，返回给 GPT 的文本上限 128 KiB；大结果需使用接口分页或文件 URL。目前支持 HTTP JSON、表单和文本结果，未实现 multipart 上传、二进制下载、OAuth 授权回调或网站专有协议的通用适配。

## 登录网站与直接操作

打开「工具 → 网站」，保存网站地址和用途，按需保存账号密码，再启用 GPT 操作。也可以点击「打开 / 手动登录」，自行登录、扫码或完成二次验证。登录状态保留在主机上的独立浏览器资料目录。

GPT 可通过 `allai_browser_sites` 和 `allai_browser` 打开网站、读取页面文字和控件、点击、填写、选择、按键、滚动、返回、截图，以及使用本地保存的凭据登录。`login` 动作在主机填入账号密码，不把密码交给模型。常见登录表单自动识别，也可配置 CSS 选择器；SSO 跳转可添加额外登录域名。验证码和二次验证需要用户完成。

浏览器由 **AllAI 主机**按需启动，需要 Chrome / Edge / Chromium。可通过 `ALLAI_BROWSER_BIN` 指定可执行文件；Linux / WSL 默认使用可见窗口，需要桌面 / WSLg。无桌面部署可设置 `ALLAI_BROWSER_HEADLESS=1`，通过工作台截图预览；需要人工验证码时使用可见浏览器。

Ubuntu 如果限制下载版 Chromium 的沙箱，可将 `ALLAI_BROWSER_BIN` 指向系统安装的 `/usr/bin/google-chrome`。自动测试使用系统 Chrome 运行网站操作浏览器。

同一时刻只保留一个操作浏览器，切换网站会释放之前的浏览器。连续 5 分钟没有工具调用后关闭浏览器，保留登录资料。资料位于数据目录 `browser/<网站ID>/`；配置中的“清除账号密码”只清除凭据；“删除网站及登录状态”同时删除这个网站的本地浏览器资料。

这四个工具通过 Codex 原生动态工具协议接入 AllAI 新建的会话，随该会话持久化。导入的旧 Codex 会话没有这些动态工具；需要工具库时新建 GPT 会话。现有原生 MCP / Skills 仍按设备配置使用。网站操作在 WSL 本地测试站点和真实 GPT 工具链验证，具体外部网站的登录与反自动化限制需按站点适配。

## 设备、额度与客户端

- 多设备：本机及 SSH Linux / WSL / Unix 主机，独立项目路径、按需连接、重连恢复；API 与操作浏览器集中在 AllAI 主机。
- 终端：Linux PTY、Windows ConPTY、SSH 交互终端，支持尺寸调整与重连。
- 文件：项目列表、文本预览、本机冲突检测保存、Range 下载、原生远程预览。
- 额度：原生 GPT / Codex 额度与重置时间；DeepSeek / Kimi 余额和自定义同站余额接口。不提供余额接口的服务明确显示未配置。
- 更新：每 12 小时检查 Codex 及本仓库的最新稳定 Release，提供发布链接；不自动替换运行中的二进制。
- 手机：响应式 PWA，由主机执行任务，详见 [手机说明](docs/mobile.md)。当前没有 APK / IPA。
- VS Code：GPT 会话、设备、原生历史、选中代码、额度、终端与工具库入口，详见 [扩展说明](vscode-extension/README.md)。

## 存储与资源

API 认证、额外请求头和网站凭据使用 AES-256-GCM 保存，主密钥位于数据目录 `vault.key`。Unix 使用 0700 目录与 0600 文件权限；同时取得数据库和主密钥的人仍可解密。备份应保留两者。网站 Cookie 由独立浏览器资料目录管理，整个数据目录应视为私密数据。

核心为 Go 单进程，使用 96 MiB 软内存目标，不常驻操作浏览器。界面复用系统浏览器；浏览器、Codex、SSH 和终端进程开销需另计。

- 同时最多 4 个 API 调用；每个请求最多 90 秒。
- 最多 8 个终端，每个保留 256 KiB 环形输出；浏览器终端保留 1,000 行。
- 事件保留最近 1,024 条，单次回放上限 1 MiB；缺口时重读快照。
- 当前页面最多保留 250 个消息项，历史从磁盘分页读取；扩展隐藏面板后关闭事件流。

测量与实际验证范围见 [测试报告](docs/validation.md)，原仓库功能对照见 [参考记录](docs/reference.md)。

## 更新与构建

源码和版本由 [serendipitylin0731/All-AI](https://github.com/serendipitylin0731/All-AI) 管理。新安装默认检查本仓库的 [Releases](https://github.com/serendipitylin0731/All-AI/releases)，已有自定义设置保持不变。版本标签、变更记录和自动发布流程见 [版本管理](docs/versioning.md)。更新 URL 也可改为自有 HTTPS 清单，或保存为空以停用 AllAI 发布源：

```json
{"version":"0.2.0","url":"https://example.com/releases/0.2.0","notes":"更新说明"}
```

源码构建需要 Go 1.26+，前端依赖已在 `web/vendor/`。修改前端依赖时需要 Node 20+：

```bash
npm ci
npm run vendor
npm run check
npm run test:models
go test -race ./...
go vet ./...
go build -o dist/allai ./cmd/allai
npx playwright install chromium
npm run test:ui
bash scripts/build.sh
```

构建脚本生成 Windows / Linux 的 amd64、arm64 程序及压缩包。Go 不在 PATH 时可设 `ALLAI_GO=/absolute/path/to/go`。扩展构建运行 `npm ci && npm run package`（在 `vscode-extension/` 下）。`scripts/probe-native-tools.py` 为显式执行的真实 GPT 联调脚本，会生成一次测试回合，只调用临时本地测试服务。
