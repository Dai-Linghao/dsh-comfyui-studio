<p align="center"><img src="./icon.svg" width="76" height="76" alt="ComfyUI Studio"></p>
<h1 align="center">ComfyUI Studio</h1>
<p align="center">Edit nodes, browse outputs and manage jobs inside DeepSeek Harness, with or without a chat.</p>
<p align="center"><a href="https://github.com/Dai-Linghao/dsh-comfyui-studio/releases/latest"><strong>Download a prebuilt release</strong></a> · <a href="README.md">中文</a> · <a href="CHANGELOG.md">Changes</a> · <a href="https://github.com/Dai-Linghao/dsh-comfyui-studio/issues">Report an issue</a></p>

## Which download do I need?

Open [GitHub Releases](https://github.com/Dai-Linghao/dsh-comfyui-studio/releases) and look under **Assets**. If no release is listed yet, use the source instructions below.

| Asset | Purpose |
| --- | --- |
| **`dsh-comfyui-studio-VERSION.zip`** | **Recommended.** Prebuilt, with plugin runtime dependencies bundled. Extract and add the folder. |
| `dsh-comfyui-studio-VERSION.tgz` | The same plugin in npm tarball format for compatible installers. |
| `SHA256SUMS.txt` | Checksums for these two downloads. On Windows, use `Get-FileHash filename`. |
| `Source code` / `Code → Download ZIP` | Developer source, not a ready-to-install plugin. |

**Check the source.** Starting with 0.7.0 the plugin ID is `@dai-linghao/dsh-comfyui-studio`. This project distributes via GitHub Releases, not npm. **The unscoped npm name `dsh-comfyui-studio` refers to another project.** Check the owner and installation source before removing a similarly named plugin.

**Migrating?** Back up settings, workflows and skills. Remove this project's previous version or upstream `dsh-comfyui` in DSH first. Never enable both: they share the `comfyui` settings row, tools, routes, storage and preset format. Recheck server and directory settings if they referenced an old package name. Do not erase your data directory.

1. Extract the named ZIP to a permanent location. Choose **Plugins → Add plugin** in DSH and select the directory containing `package.json` and `cordis.patch.yml`, not the ZIP or its parent folder. Do not move or remove a linked directory. Restart only if prompted by DSH.
2. In **Settings → ComfyUI Studio**, save the server URL (default `http://127.0.0.1:8188`) and choose **Test saved address**. For a container or remote installation, localhost is relative to the DSH backend.
3. From **ComfyUI Studio → Workflows**, import an **API-format** workflow exported by ComfyUI, or extract a runnable graph from a canvas saved on the server.
4. For local assets, configure an absolute output directory (`outputDir`) readable by DSH. Installation paths (`comfyuiDirs`) do not replace it. Leaving it blank disables asset scanning and deletion.

Recommended DSH: `0.3.0-rc.3`. Not every version accepted by the manifest has been tested on a real installation. Prebuilt releases need no manual npm install or compilation. Bring your own server, models, custom nodes and workflows. No personal planner, private library or skills are bundled.

## Experiment without changing the workflow

1. In **Create** select a saved workflow, or open it from its library card. Only exposed parameters appear. To add a field, use the node editor's parameter view. Create uses temporary overrides. **Save & open Create** in the editor saves the workflow first.
2. On a workflow that exposes steps, CFG and seed, compare `8,12,16` steps against `1,1.5` CFG at a fixed seed. This gives six jobs. The panel accepts at most 16 plans, not necessarily 16 output files. Uploads go to the configured server.
3. Check the preview, including dependencies, actual values and warnings. Previewing does not enqueue anything and cannot guarantee GPU capacity or custom node execution. Confirm explicitly within five minutes. Recheck after changing inputs, workflow or server.
4. If the reply is lost, recover the receipt or check the queue before retrying. Receipts are held in a bounded in-memory cache for up to ten minutes, not across restarts. A server-side timeout can still leave an unknown outcome. Do not blindly resubmit the batch.
5. In **Assets → Details**, inspect supported ComfyUI PNG fields. Choose a saved workflow and review the matching values before filling in a new draft. Files, uploads, sensitive fields and unmatched bindings are not automatically restored. Choose **Compare** on A, then **Vs A** on B for a slider or side-by-side view with parameter differences. Images without metadata can still be compared visually.

To try this without generating anything, stop after preview. Use **Save a copy** in the editor to keep a separate workflow without copying its skill pack.

- **Sidebar and floating panel:** browse local content offline, reconnect automatically, and use the same library while chatting.
- **API canvas:** search, drag, zoom, locate sources, undo and edit bound defaults. Live metadata provides model options and compatible sources for existing input links. This is not a full ComfyUI canvas: adding arbitrary nodes is unsupported and positions are not persisted. Save before reloading the window. Advanced JSON and parameter editors remain available. Explicit run parameters take precedence over defaults.
- **Library and assets:** search descriptions and tags, transfer presets with skills, browse folders and select images across pages.
- **Jobs:** ask the agent to list workflows first, run single jobs or submit 1–100 plans with `run_batch`, then monitor the queue.

## Privacy and safety

- Storage defaults to `$DSH_HOME/data/dsh-comfyui`, falling back to `~/.dsh/data/dsh-comfyui`. **Asset deletion permanently removes actual files.** Clearing a queue or history affects other sessions using that server.
- Use only trusted servers and HTTPS for remote endpoints. Use DSH credentials or an environment variable (default `COMFYUI_API_KEY`), not URL credentials. Workflows, prompts and uploads may reach the selected server. Models may see server URLs, local paths, filenames, tool results and skills.
- Review presets before sharing: they may include default prompts and every file in an attached skill pack. Never run untrusted scripts. Redact secrets and private content in issue reports.

## Build from source

Use Node.js 24 LTS (24.11 or later) and npm 11. From the repository root:

```sh
npm ci --ignore-scripts
npm run check
```

Add the built directory in DSH. To build distribution archives use `npm run release` (requires system `tar`). See [release instructions](RELEASING.md).

## Credits and license

Maintained by [Dai-Linghao](https://github.com/Dai-Linghao). Independent community fork of [fandc520/dsh-comfyui](https://github.com/fandc520/dsh-comfyui) 0.5.5, not an official release by DeepSeek, ComfyUI or the upstream author. [MIT](LICENSE), retaining Copyright (c) 2026 dsh-comfyui contributors. Releases include third-party notices. Models, nodes and imported content retain their own licenses.
