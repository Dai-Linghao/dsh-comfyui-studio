# ComfyUI Studio for DeepSeek Harness

[中文](README.md) · English

`dsh-comfyui-studio` is an independent community fork of [fandc520/dsh-comfyui](https://github.com/fandc520/dsh-comfyui) 0.5.5. It is not an official release by DeepSeek, ComfyUI or the upstream author. It retains the `dsh-comfyui` package name, tools and data format. **Do not install or enable both versions together.** Installing the upstream npm package does not install Studio.

## Features

- Open **ComfyUI Panel** in the sidebar without a conversation, or use the floating panel in a chat. Browse local workflows and configured disk assets while offline. The panel reconnects automatically and also offers a manual retry.
- Find a workflow and **save a copy** before experimenting. Browse auto-arranged API nodes, drag, zoom, search, edit properties and keep exposed parameters in sync. When connected, switch an existing input to a compatible source of the same type. The parameter editor and advanced JSON editor remain available.
- This is an **API workflow editor**, not the full ComfyUI canvas. It cannot create arbitrary nodes. Visual layout is not written to the execution graph. Extract saved ComfyUI canvases into executable workflows first.
- Import or export presets with skills, browse assets and monitor jobs. Ask the agent to list workflows before running one. `run_batch` supports 1–100 plans per batch. No models, personal workflows, private planner or user skill packs are included.

## Build and install

Use Node.js 22.19+ on the 22.x line or 24.11+, npm and DeepSeek Harness Desktop or Web. DSH `0.3.0-rc.3` is recommended; not every version permitted by the manifest has been tested. Generation requires your own ComfyUI server, models and nodes.

1. Download this fork to a dedicated permanent directory. In the directory containing `package.json`, run:

   ```sh
   npm install
   npm run check
   ```

   `check` validates types, builds both halves and runs offline tests. Repeat after edits. Maintainers can inspect the built package with `npm pack --dry-run --ignore-scripts`.
2. If an existing plugin uses the same package name, back up its configuration, workflows and skill packs before removing it in the plugin manager. In DSH, choose **Plugins → Add plugin** and select the built directory. Keep the directory in place for linked installations.
3. Under **Settings → ComfyUI**, test the server URL (default `http://127.0.0.1:8188`). Set `outputDir` to the absolute path of the output directory accessible to DSH. Leaving it blank disables asset operations; `comfyuiDirs` lists installation directories, not output roots.

## Privacy and safety

- The default store is `$DSH_HOME/data/dsh-comfyui`, falling back to `~/.dsh/data/dsh-comfyui`. Upstream and Studio may share this store. **Deleting an asset permanently deletes the actual file.** Back it up first.
- Use only trusted servers and HTTPS for remote endpoints. Use DSH credentials or an environment variable (default `COMFYUI_API_KEY`), never credentials in URLs. Workflows, prompts and uploads may reach your chosen server. The model may receive the server address, local paths, filenames, tool results and skill contents.
- Presets can include the full workflow, default parameters, prompts and every file in an attached skill pack. Review and sanitize before sharing. Do not run untrusted scripts or provide secrets at a preset’s request.

## License

[MIT](LICENSE), retaining Copyright (c) 2026 dsh-comfyui contributors. Studio uses original icons and does not ship upstream screenshots or brand artwork. Third-party nodes, models and imported files remain subject to their respective licenses.
