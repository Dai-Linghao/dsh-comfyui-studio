<p align="center"><img src="./icon.svg" width="76" height="76" alt="ComfyUI Studio"></p>
<h1 align="center">ComfyUI Studio</h1>
<p align="center">在 DeepSeek Harness 里调节点、看作品、管队列，不用先开一个对话。</p>
<p align="center"><a href="https://github.com/Dai-Linghao/dsh-comfyui-studio/releases/latest"><strong>下载免编译版</strong></a> · <a href="README.en.md">English</a> · <a href="CHANGELOG.md">更新记录</a> · <a href="https://github.com/Dai-Linghao/dsh-comfyui-studio/issues">反馈问题</a></p>

## 安装：下载哪个文件？

打开 [GitHub Releases](https://github.com/Dai-Linghao/dsh-comfyui-studio/releases)，在 **Assets** 里选择。若未看到发行版，请先按文末方式从源码构建。

| 文件 | 用途 |
| --- | --- |
| **`dsh-comfyui-studio-版本号.zip`** | **推荐**。已编译，内含插件运行依赖，解压后添加本地目录。 |
| `dsh-comfyui-studio-版本号.tgz` | 同一插件的 npm 格式压缩包。适合支持 tarball 的安装器。 |
| `SHA256SUMS.txt` | 核对本次发布的两个文件。Windows 可用 `Get-FileHash 文件名`。 |
| `Source code` / `Code → Download ZIP` | 开发源码，不能直接当成上面的安装包。 |

**已有原版或旧版？** 先备份设置、工作流和技能包，再从 DSH 插件管理器移除旧插件。Studio 从 0.6.0 起使用新包名 `dsh-comfyui-studio`，仍沿用 `comfyui` 配置项、工具名、路由、数据目录和预设格式。**不能和 `dsh-comfyui` 同时启用**。旧配置若绑定了原包名，请在安装后重新确认服务器与目录。

1. 将命名 ZIP 解压到长期保留的目录。打开 DSH **插件 → 添加插件**，选择包含 `package.json` 和 `cordis.patch.yml` 的那一层，而不是 ZIP 或外层下载目录。安装后不要移动或删除该目录。若版本提示需要重启，请按 DSH 提示处理。
2. 在 **设置 → ComfyUI Studio** 保存服务地址（默认 `http://127.0.0.1:8188`），点「测试已保存地址」。如果 DSH 在远程机器或容器中，`127.0.0.1` 指的是 **DSH 后端所在环境**。
3. 在左侧栏打开 **ComfyUI Studio → 工作流 → 导入 JSON**，选择 ComfyUI 导出的 **API 格式**。也可展开「ComfyUI 端保存」，从已保存的画布中提取可运行部分。
4. 如需查看本地资产，在设置中填写 DSH 可读取的**输出目录绝对路径** `outputDir`。它不是安装目录 `comfyuiDirs`。留空时不扫描也不删除资产。

推荐 DSH `0.3.0-rc.3`，并非所有声明兼容的版本都经过实机验证。插件不包含 ComfyUI、模型、自定义节点、个人工作流、私人规划器或技能包。使用预编译版不需要自己运行 npm 或 TypeScript 编译器。

## 第一次试用

**工作流 → 节点编辑 → 选择 KSampler → 改步数 → 另存副本**。这会保存一个独立的工作流，不提交生成任务，也不复制原技能包。重新打开副本核对默认值，再按需要运行。

| 场景 | Studio 提供什么 |
| --- | --- |
| 集中管理或边聊边看 | 左侧栏宽版工作台和会话浮窗共用工作流库。离线时仍可看本地内容，连接恢复后自动加载远程数据。 |
| 不想逐行改 JSON | 节点画布支持搜索、拖动、缩放、上游定位和撤销。在线时可读取模型选项、切换已有输入的同类型来源。已绑定参数的默认值同步更新。 |
| 管理预设和素材 | 可按标签、名称和描述查找工作流，导入导出带技能包的预设，按文件夹预览完整图片、跨页选择。 |
| 批量任务 | 在对话中先让助手列出工作流，再按需运行。`run_batch` 每批 1–100 项；可在队列查看状态。 |

这是 API 工作流编辑器，不是完整原生画布。不能任意新增节点，拖动位置不写入执行图。草稿只保留在当前窗口内存中，刷新前请保存。高级 JSON 与「可调参数」仍可使用；运行时显式参数优先于已绑定默认值。

## 数据、隐私和安全

- 默认数据目录 `$DSH_HOME/data/dsh-comfyui`，未设置时为 `~/.dsh/data/dsh-comfyui`。**删除资产会永久删除真实文件**。清空队列或历史影响同一服务的其他会话。
- 仅连接可信服务；远程使用 HTTPS。通过 DSH 凭据或环境变量（默认 `COMFYUI_API_KEY`）提供密钥，不要把凭据写进网址。工作流、提示词和上传素材可能发往所选服务；模型可能看到服务器地址、路径、文件名、工具输出和技能内容。
- 分享预设前检查完整工作流、默认提示词和所有附带文件。不要执行陌生预设中的脚本。反馈问题时请遮盖凭据、私人路径和图片。

## 从源码构建

使用 Node.js 24 LTS（至少 24.11）、npm 11，在仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run check
```

检查通过后可将已构建的项目目录添加到 DSH。制作安装包用 `npm run release`，详见[维护与发布](RELEASING.md)。

## 来源与许可

由 [Dai-Linghao](https://github.com/Dai-Linghao) 维护，基于 [fandc520/dsh-comfyui](https://github.com/fandc520/dsh-comfyui) 0.5.5 的独立社区分支，非 DeepSeek、ComfyUI 或原作者官方版本。沿用 [MIT](LICENSE)，保留 Copyright (c) 2026 dsh-comfyui contributors。发行包附第三方许可。模型、节点和用户导入内容遵循各自许可。
