# 发布 ComfyUI Studio

只在此公开仓库操作。不要把个人版、工作流、运行日志、技能包、密钥、图片或整份 `node_modules` 提交到这里。保留上游 MIT 许可。插件的运行入口使用 Studio 包名，但不支持和原版同时启用。

## 验证候选版本（不公开）

1. 使用 Node.js 24 LTS（至少 24.11）、npm 11 和系统 `tar`。提交前检查 `git status`。修改版本用 `npm version 0.7.1 --no-git-tag-version`（示例），同步更新 `CHANGELOG.md`。不要手改锁文件。安装标识使用 `@dai-linghao/dsh-comfyui-studio`，保持 `private: true`，不向 npm 发布。
2. 在干净的工作副本运行：

   ```sh
   npm ci --ignore-scripts
   npm run release
   ```

   脚本执行类型检查、构建、离线测试，随后只用允许清单打包，收集所用依赖许可，分别解包并在临时目录运行宿主模拟测试。产物在 `release/v<版本>/`。不要直接发布项目根目录的 `npm pack` 产物。
3. 在没有原版的独立测试配置中安装 ZIP，检查侧栏、会话浮窗、离线重连、导入及另存副本。用测试数据检查队列与资产。不要对个人素材做删除测试。检查压缩包内容和 SHA-256。
4. 推送 `main` 或在 Actions 中手动运行 **Build and release**，等待构建通过。PR、`main` 及手动构建只生成短期 Actions 附件，不创建 GitHub Release。

## 正式发布（远程公开操作）

确认版本、修改内容、发布权限及目标仓库后，在已推送的目标提交执行：

```sh
git tag -a v0.7.0 -m "ComfyUI Studio 0.7.0"
git push origin v0.7.0
```

仅推送与清单版本完全一致的 `vX.Y.Z` 标签才会创建公开 Release。发布 job 不拉取或执行项目代码，仅下载同次构建附件并调用 `gh release create`。无需提供个人令牌；仓库必须允许 Actions 及发布 job 获得 `contents: write`。不要在普通分支推送时自动打标签。若版本已发布，不覆盖用户已下载的包；修复后递增版本。

发布后用未登录浏览器检查 Release 下载链接，核对两个命名附件和校验文件。从 GitHub 下载的包只与同一次发布的校验文件比较；不同操作系统的构建不保证逐字节一致。
