# 验证记录

日期：2026-11-26（Asia/Shanghai）。环境：WSL2 Ubuntu 24.04、Linux amd64、Go 1.27.4、Node 20.20.2、Codex CLI 0.172.0。

## 验证结果

- `go test -race ./...`：15 项核心测试通过。覆盖认证、凭据加密和脱敏、API 认证方式、JSON / 表单与路径参数、目录分页、原生工具注册和结果回传、浏览器登录 / 填写 / 点击 / 登录状态恢复，以及原有事件、终端、文件、历史与原生选项兼容。
- `go vet ./...`、JavaScript 语法检查通过；3 项模型目录能力测试、3 项版本与发布记录校验测试通过。
- Playwright Chromium 10 项界面测试通过：GPT 专用界面、API 库保存 / 编辑 / 测试、真实终端与重连、文件与设置、手机布局、首页直接选择版本和思考强度、新空会话兼容、PWA 缓存、归档只读浏览、Fast / Ultrafast / Ultra / Plan / 权限、草稿恢复，以及网站凭据保存和登录预览。
- 真实 GPT 回合成功调用临时本地 API，再使用保存的凭据登录临时本地网站、点击验证表单，并在最终回复中使用两边返回的验证值。见 [原生工具链记录](native-tools-probe.json)。测试未访问用户的真实登录网站，没有要求 GPT 读取文件或执行命令。
- 真实 Codex daemon 已核对账户、10 个普通目录模型、真实额度、历史、创建和继续回合、归档。原生 Fast=priority、Ultra=ultra、摘要、Plan 和只读权限的通知记录见 [原生设置记录](native-options-probe.json)；这份设置核对没有启动生成回合。
- [真实目录界面截图](screenshots/native-options.png) 显示输入框下方的直接版本 / 思考强度下拉、Fast 和独立 Ultra。
- Windows amd64 `.exe` 已原生执行，HTTP 服务、认证、ConPTY 和 WebSocket 输入输出通过，命令返回 `windows42`。
- Windows / Linux 的 amd64、arm64 四个平台构建成功；ARM 程序未在真机运行。
- VS Code 扩展通过 TypeScript 检查、3 项客户端测试和 VSIX 打包。聊天主模型为 GPT，第三方 API 显示为工具。

## 内存

通过 `python3 scripts/measure.py` 测量，原始数据见 [measurements.json](measurements.json)。

| 情况 | 核心 RSS | Go 堆 |
| --- | ---: | ---: |
| 空闲，无 Codex 连接及操作浏览器 | 9.75 MiB | 1.13 MiB |
| 一个终端 | 9.75 MiB | 1.44 MiB |
| 连接 Codex | 9.75 MiB | 1.64 MiB |

3 秒空闲采样为 0.0% CPU。该结果仅统计 AllAI Go 核心，排除界面浏览器、操作浏览器、shell、SSH 和 Codex daemon，不代表长期峰值。96 MiB 为 Go 软目标，不是全进程硬上限。

操作浏览器按需启动，同一时刻保留一个，5 分钟没有工具调用后关闭。无网站操作时不启动浏览器进程。Cookie 保留在主机独立资料目录中。

## 验证边界

- 第三方 API 使用真实 HTTP 本地服务测试；未提供 DeepSeek、Kimi、豆包的真实 Key，未核验真实账户计费及模型权限。
- 登录与页面操作已在 WSL 的真实 Chromium 和真实 GPT 工具链验证。外部网站、复杂 iframe / 弹窗、反自动化机制和各站点登录流程需要具体适配；验证码 / 二次验证由用户完成。Windows 的浏览器登录流程尚未单独实测。
- 未提供第二台 SSH 主机，跨设备代码已实现，未进行外部主机联调。
- 手机已验证 390 × 844 布局和 PWA 资源，没有 Android / iOS 真机安装记录，不提供 APK / IPA 或后台 Web Push 保证。
- VSIX 尚未在真实 VS Code 扩展宿主人工走完全流程；复杂原生审批在完整工作台处理。
- 动态 API / 浏览器工具用于 AllAI 新建的会话；导入的旧 Codex 会话未注册这些工具。调用工具需要 AllAI 主机在线。
- AllAI 更新检查默认使用项目 GitHub Releases；版本标签触发自动构建发布，远端构建结果以 Actions 记录为准。
