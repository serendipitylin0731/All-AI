# 参考版本与实现边界

参考项目：[Galuisss/Nexus](https://github.com/Galuisss/Nexus)，固定核对提交 `608de9841995efa9674e75ccc608b35f258e2884`，提交时间 2026-11-26 20:41:04（Asia/Shanghai）。

该提交的说明为「Improve session recovery, search, and file previews」。本项目重新读取了 README、guide、api-contract、ui-spec，并只读检查 daemon 传输定义，以确认 `codex app-server proxy` 在 stdio 上传输的是 WebSocket 帧而非 JSONL。本项目中的实现均在空工作区独立编写，没有向参考仓库写入任何内容。

| 参考能力 / 更新 | AllAI 对应实现 |
| --- | --- |
| Codex 原生能力 | 完整 JSON-RPC 入口、原生流式事件、原生请求响应，不复制或覆盖用户的 Codex 配置 |
| 共享运行时 | 本机 / SSH 启动或复用 daemon，直接在管道上实现 WebSocket 客户端 |
| 会话恢复 | 持久化观察的会话 ID；恢复后 resume；慢连接 / 历史窗口缺口触发快照重读 |
| 事件游标 | 服务 epoch + 单调序号；持久化有界回放；过期 / 换 epoch 重新同步 |
| 历史排序 | 原生 `recency_at`，按最后活动排序 |
| daemon 协议兼容 | 若 daemon 明确返回 `list_turns is not supported`，使用官方 `thread/read` 读取并转换为带锚点游标的分页；新空会话不在首条消息前 resume |
| HTTP 连接池恢复 | 复用有界连接池；连接错误正常结束并显示错误；请求取消、超时，不自动重试生成以避免重复计费 |
| 本机文件链接 | 项目文件列表、文本编辑、下载接口；限制在登记项目内，检查符号链接 |
| 断点下载 | 本机 `http.ServeContent`，支持 Range / 206 |
| PDF.js 内嵌阅读器 | 暂未实现，保留原文件下载 |
| 原生额度 | 直接展示 `rateLimitsByLimitId`、重置时间及 `rateLimitResetCredits.availableCount` |
| 第三方余额 | 读取服务商公开接口，不从本地用量推断账户余额 |

暂未实现 Nexus 的群聊自动编排、跨设备 MCP 控制面、工具返回编号 / 语义投影压缩、全文索引，以及远程文件的断点下载和并发安全编辑。原生 MCP、Skills、模型工具运行仍由 Codex 自己提供，用户可通过原生 RPC 访问更高级功能。

主对话只使用 GPT。第三方模型和网站 API 保存为工具，由 GPT 通过原生动态工具协议按需调用。浏览器工具按需启动 Chrome / Edge / Chromium，支持保存登录与页面操作；multipart、二进制流及站点专有协议未通用适配。远程 SSH Codex 目标为 Unix / Linux / WSL；Windows 主机可原生运行 AllAI 和 ConPTY，本地 Codex 的可用能力取决于安装的 Windows Codex CLI。

原生 RPC 协议以安装的 Codex 版本为准。已核对本机 `codex-cli 0.172.0` 的生成 JSON Schema；原生高级方法可能随 Codex 版本变化。

## 会话选项逐项对照

另行逐项读取了原仓库同一提交的 `static/composer.js`、`core.py`、`session_state.py`、`goals.js`，并使用 `codex app-server generate-json-schema --experimental` 核对隐藏在默认 schema 之外的原生设置接口。

| 原仓库行为 | AllAI 实现 |
| --- | --- |
| 模型及版本（直接下拉） | 使用原生 `model || id`，名称来自 `displayName`；读取分页目录并请求 `includeHidden:true`，同时支持手填版本 ID |
| 思考强度（直接下拉） | 根据该版本 `supportedReasoningEfforts` 生成全部档位，保留原生 English 标签，包含版本提供的 None / Minimal / Low / Medium / High / Extra high / Max / Persistent |
| 速度 | 普通为 `default`；Fast 使用该模型的 tier ID 或 `priority`；Ultrafast 及其他档位按 `serviceTiers` / `additionalSpeedTiers` 提供 |
| Ultra | 使用原生 `effort:ultra`，独立于 Fast；强度栏为禁用的 Auto，关闭恢复保存的普通强度 |
| 切换版本 | 使用新版本兼容的默认值或该版本保存值；不套用不兼容的旧版本强度、速度 |
| 默认选项 | 模型默认及每版本推理 / 速度保存在主机；新会话按该执行设备目录校验后应用，权限仍按会话设置 |
| 原生设置 | `thread/settings/update`；运行时 `turn/settings/update`，返回当前回合后续步骤或下一回合生效 |
| 摘要 | 原生 auto / concise / detailed / none |
| Plan | 原生 `collaborationMode`，同步其 model 和 reasoning_effort，避免模式设置覆盖新选择 |
| 权限 | 只读、项目可写、完全访问、审批策略及审批处理者；更多原生 JSON 支持命名权限 profile、禁用插件和 environments |
| API 与网站工具 | 第三方服务保存在工具库，不进入主模型选择；服务、接口及网站是否允许 GPT 调用可独立设置 |
| Goal 与任务 | 原生目标、预算、暂停 / 继续 / 清除、停止前先暂停目标；查看和停止后台终端任务 |
| 输入及恢复 | 每会话草稿保存；重连恢复阅读位置和展开的工具记录；上下文使用 last，而非累计 total |

真实运行时核对结果见 [原生设置通知](native-options-probe.json)；`sampledTurns:0` 表示该设置核对没有启动生成回合。对照只针对已列出的行为，不等于已复制 Nexus 的所有扩展功能。

接口资料：

- [Nexus API 与协议](https://github.com/Galuisss/Nexus/blob/608de9841995efa9674e75ccc608b35f258e2884/docs/api-contract.md)
- [DeepSeek 余额](https://api-docs.deepseek.com/zh-cn/api/get-user-balance/)
- [Moonshot 开放平台](https://platform.moonshot.cn/docs)
- [火山方舟第三方工具接入](https://docs.volcengine.com/docs/ark/integrate-third-party-tools?lang=zh)

真实 GPT 对 API、保存凭据登录及点击表单的完整联调记录见 [工具链记录](native-tools-probe.json)。浏览器驱动采用 [chromedp](https://github.com/chromedp/chromedp)，使用主机安装的浏览器。

第三方依赖为 bbolt、gorilla/websocket、creack/pty、conpty、chromedp、cdproto、go-json-experiment、xterm、marked、DOMPurify、ws。构建锁文件记录实际版本，第三方文件保留自身许可。
