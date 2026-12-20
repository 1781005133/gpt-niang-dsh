# 发布独立桌面版

使用仓库 `main` 的干净检出，不从用户运行目录或开发快照打包。桌面程序、桥接插件分开发布；不要把 `node_modules`、本机日志、设置、缓存、`audit/`、`vendor/` 或 `dist/` 提交进仓库。

1. 同步桌面包、lockfile、插件描述的版本号，检查作者署名和图片非商业分发声明。除非有独立的桥接版本变更，不重打桥接。
2. 在 Windows x64 配置 Node 24、.NET Framework C#、MSVC x64 和 Windows SDK，并在 `desktop/` 下安装锁定依赖。运行本版适用的隔离测试和隐藏窗口验收，不用实际个人状态或账号跑测试。
3. 在仓库根目录，用干净的 Git 提交构建，不给发布包使用 `--candidate-working-tree`。包内构建记录应与目标标签指向同一提交。

```powershell
node desktop/scripts/build-release.mjs --output dist/beta4-candidate-release
node tools/test-beta4-hidden.mjs beta4-candidate-release
```

4. 核对 ZIP 的内置清单和 `SHA256SUMS.txt`。普通推送源码和新标签（不强推、不改历史标签），然后在 GitHub 新建草稿。用该次输出的 Windows ZIP 和 `SHA256SUMS.txt` 作为 Releases 附件。标签形如 `v0.1.0-beta.10`，Beta 标为预发行。
5. 对照本地 SHA-256 和 GitHub 附件记录，确认两个附件都已上传并关联正确提交，再公开预发行。README 链接到版本页；无需把自动更新源指向 Releases。

只通过 GitHub CLI 或 Git 的官方凭据入口登录，勿记录或提交 token。完整署名和再分发条件见[出处与署名](ATTRIBUTION.md)。
