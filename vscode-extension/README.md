# AllAI Workbench

先启动 AllAI 核心，安装 VSIX 后执行 **AllAI: 连接工作台**，输入服务地址与启动时的连接密钥。

聊天和工作只使用 GPT。侧栏显示设备、项目和启用的 API 工具；DeepSeek、Kimi、豆包及网站 API 是供 GPT 调用的工具，不作为主对话模型。

- **新建会话**选择设备、GPT 版本、思考强度及速度。
- **GPT 版本、思考强度与 Fast 选项**修改当前会话；Ultra 与速度独立。
- **打开原生 Codex 历史**继续已有会话，支持选中代码发送、流式回复、停止和设备交互终端。
- **查看 Codex 额度**读取原生额度；状态栏显示主要窗口剩余额度。
- **打开完整工作台**管理 API、登录网站、处理原生审批和复杂输入请求。

AllAI 新会话自动接入主机的 API 和浏览器工具；调用结果返回给 GPT，密钥由主机附加。网站账号与密码在工作台本地配置。复杂登录验证需要在主机操作浏览器完成。

连接密钥存于 VS Code SecretStorage，按地址隔离。扩展不启动第二套后端，无固定轮询；面板隐藏时断开事件流。扩展以纯文本显示回复。

开发：`npm ci && npm run check && npm test && npm run package`。
安装：从 [Releases](https://github.com/serendipitylin0731/All-AI/releases) 下载对应版本的 VSIX，在 VS Code 扩展菜单选择「从 VSIX 安装」。
