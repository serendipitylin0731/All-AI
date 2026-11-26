# 版本管理

源码和版本统一保存在 [serendipitylin0731/All-AI](https://github.com/serendipitylin0731/All-AI)。主分支为 `main`，发布标签使用 `v主版本.次版本.修订版本`，例如 `v0.1.0`。

`VERSION` 是版本号的来源。Go 核心、根包、VS Code 扩展及 npm 锁文件必须一致，构建和 CI 会检查；VSIX 文件名自动读取扩展版本。

发布下个版本：

```bash
python3 scripts/version.py set 0.2.0
# 在 CHANGELOG.md 添加 0.2.0 更新记录。
python3 scripts/version.py check
git add VERSION CHANGELOG.md internal/core/server.go package.json package-lock.json vscode-extension/package.json vscode-extension/package-lock.json
git commit -m "release: prepare v0.2.0"
git push origin main
git tag -a v0.2.0 -m "AllAI v0.2.0"
git push origin v0.2.0
```

普通提交和 PR 执行自动测试。推送版本标签后，CI 核验标签与文件版本，测试 Linux 核心、界面、扩展及 Windows 原生运行，构建四个平台的二进制和安装包；全部通过后发布 GitHub Release，附带 VSIX 和 SHA256SUMS。已有同名 Release 不会被自动覆盖。

下载地址：[Releases](https://github.com/serendipitylin0731/All-AI/releases)。首次发布完成前可能没有安装包；流程状态见 [Actions](https://github.com/serendipitylin0731/All-AI/actions)。

新安装默认检查本仓库最新稳定 Release。已有用户自定义的更新地址及自动检查开关保持不变；设置页将更新 URL 保存为空可停用 AllAI 发布源。检查只显示新版本和发布链接，不覆盖运行中的文件。

仓库不保存运行数据库、网站浏览器资料、API Key、连接密钥、依赖目录或编译产物。可执行文件和安装包保存在 Releases 及构建产物中。
