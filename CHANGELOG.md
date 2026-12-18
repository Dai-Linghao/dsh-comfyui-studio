# ComfyUI Studio · 0.7.0

**下载命名 ZIP，解压后选择包含 `package.json` 的目录安装。** 技术标识改为 `@dai-linghao/dsh-comfyui-studio`。npm 同名裸包属于其他项目。请先核对旧插件的来源，备份并移除本项目旧版或上游版，不要并装。

- 创作：临时参数、重复生成和双轴数值实验，每次最多 16 组。预检冻结最终参数，确认后排队，不修改工作流默认值。
- 防重复：同一个预检凭据只执行一次；支持查询短期回执。状态不确定时请核对队列，勿盲目重发。
- 资产：按需读取本地 PNG 生成信息，确认后回填匹配参数；支持双图滑杆、并排和参数差异。
- 进度：同时兼容 `progress` 与 `progress_state`，按任务隔离、断线重连、清理结束事件。

**English:** Download the named ZIP from this GitHub repository. Remove the previous Studio or upstream plugin after backing up. The unscoped npm package is unrelated. New: temporary parameter forms, numeric grids, preflight and explicit submission, short-lived receipts, PNG reuse, side-by-side/slider comparisons and updated WebSocket progress.

## 0.6.0

首个独立打包版本。**请下载名字以 `dsh-comfyui-studio-` 开头的 ZIP**，解压后在 DSH 中添加包含 `package.json` 的目录。GitHub 自动提供的 Source code 不是安装包。升级前先备份，移除原版或旧版插件，不要并装。

- 独立包名 `dsh-comfyui-studio`；保留 `comfyui` 配置项、工具名、预设格式及工作流数据目录。
- 侧栏工作台和会话浮窗；离线查看本地内容，服务恢复后自动重连。
- API 工作流节点画布、参数联动、同类型输入换源、撤销与副本。
- 工作流搜索、等比缩略图、批量选择、队列清空确认及技能文件防覆盖。
- 发行包内置插件运行依赖，不包含模型、个人工作流、私人规划器或密钥。

**English:** Download the named ZIP asset, extract it, then add the directory containing `package.json` in DeepSeek Harness. GitHub's “Source code” archives require a build. Back up data and remove the upstream or previous plugin first. Studio uses a new package name but shares tools, settings and data with upstream. This release includes the sidebar, floating panel, reconnect, API node inspector, workflow search, asset browser, queue confirmations and bundled runtime dependencies. Bring your own ComfyUI server and models.
