# ComfyUI Studio · 0.6.0

首个独立打包版本。**请下载名字以 `dsh-comfyui-studio-` 开头的 ZIP**，解压后在 DSH 中添加包含 `package.json` 的目录。GitHub 自动提供的 Source code 不是安装包。升级前先备份，移除原版或旧版插件，不要并装。

- 独立包名 `dsh-comfyui-studio`；保留 `comfyui` 配置项、工具名、预设格式及工作流数据目录。
- 侧栏工作台和会话浮窗；离线查看本地内容，服务恢复后自动重连。
- API 工作流节点画布、参数联动、同类型输入换源、撤销与副本。
- 工作流搜索、等比缩略图、批量选择、队列清空确认及技能文件防覆盖。
- 发行包内置插件运行依赖，不包含模型、个人工作流、私人规划器或密钥。

**English:** Download the named ZIP asset, extract it, then add the directory containing `package.json` in DeepSeek Harness. GitHub's “Source code” archives require a build. Back up data and remove the upstream or previous plugin first. Studio uses a new package name but shares tools, settings and data with upstream. This release includes the sidebar, floating panel, reconnect, API node inspector, workflow search, asset browser, queue confirmations and bundled runtime dependencies. Bring your own ComfyUI server and models.
