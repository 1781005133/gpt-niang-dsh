# DSH 独立龙娘 0.1.0-beta.10

Windows x64 预发行。基于 [GPT-Niang v1.4.0-beta.3](https://github.com/T7moris/GPT-Niang/releases/tag/v1.4.0-beta.3)，适配 [v1.4.0-beta.4](https://github.com/T7moris/GPT-Niang/releases/tag/v1.4.0-beta.4)（`41e324e9f2a8fbd7a8a4348e5fff7275cbe267b6`）。独立版版本号和上游分开管理。

- 点击新音立即播放，旧声以 8 ms 淡出；最多两条尾声，不排队。原有松手延时和完成播报保持独立。
- 右键菜单「重启独立龙娘」和包内命令共用一套逻辑。只重启龙娘，不重启 DSH 或 Codex；编辑未完成、独立安装更新占锁、停止或暂停优先。
- 只有原生 Codex 模式的临时额度子进程禁用插件，并先用 stdin EOF 请求正常退出，超时才终止。DSH 默认桥接协议未变。
- 隐藏 Electron 验证中，验证台、挂件、灯效、设置和编辑器均保持不可见。最小化与还原在测试中模拟，不改变正常使用行为。
- 一并纳入已验证的 Windows 打包宿主识别和 DSH 完成播报重连改进：识别时读取受限的本地公开包元数据；重连仅补发足够新且确实晚于旧游标的事件，避免历史补播和重复播报。

从 [GitHub 预发行页](https://github.com/1781005133/gpt-niang-dsh/releases/tag/v0.1.0-beta.10) 下载 ZIP 和校验值，按[安装指南](INSTALL.md)升级。此包只更新独立桌面程序，兼容已有桥接，不包含 DSH 插件安装包；默认无自动下载更新源。

验收覆盖隔离的点击音序、额度协议进程、重启请求保护、桥接快照、安装更新策略，以及开启 Chromium 沙箱的真实隐藏窗口。没有使用真实账户向 Codex 查询额度；物理声卡、多屏和登录任务行为不属于这次发布验证。代码和素材许可分别见[出处与署名](ATTRIBUTION.md)。
