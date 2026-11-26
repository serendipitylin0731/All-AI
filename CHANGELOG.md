# 更新记录

## [0.1.2] - 2026-11-26

- 修复发布记录测试对初版文案的依赖，按当前版本的记录边界验证内容。
- 完整发布流程继续校验 Windows、Linux、网站浏览器操作及 VS Code 扩展后上传安装包。

## [0.1.1] - 2026-11-26

- 固定 Linux CI 环境并使用系统安装的 Chrome，修复构建机上浏览器登录测试无法启动的问题。
- 发布校验只包含当前版本的安装包与 VSIX，避免本地旧插件包进入新版本校验清单。
- 更新插件安装说明，统一从 GitHub Releases 获取与核心匹配的版本。

## [0.1.0] - 2026-11-26

- 独立 GPT 工作台，版本、思考强度直接下拉选择，支持原生 Fast、Ultrafast、Ultra 和 Plan。
- API 工具库保存模型 API 及普通网站 / 业务 API，支持加密认证、接口配置、测试及 GPT 原生工具调用。
- 网站工具支持保存凭据、保留登录状态、读取页面、点击、填写、提交和截图，浏览器按需启动。
- 保留 Codex 原生账户、额度、历史、审批、MCP、Skills、Goal、多设备、SSH、交互终端及文件操作。
- 提供 Windows / Linux 的 amd64、arm64 安装包、手机 PWA 和 VS Code 扩展。
- 加入版本一致性检查、自动测试、版本标签及 GitHub Releases 构建流程；更新检查默认使用本仓库。

验证：WSL 核心与界面测试、Windows 原生 HTTP / ConPTY、真实 GPT 调用本地 API 并登录操作本地测试网站。完整范围见 [验证记录](https://github.com/serendipitylin0731/All-AI/blob/v0.1.0/docs/validation.md)。
