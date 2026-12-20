# 安装指南

本文件面向使用者。开发与构建说明见仓库根 [README](../README.md)。

## 桌面挂件

**这是独立移植版，不修改、不覆盖已安装的任何挂件或 DSH 配置。**

1. 把发行 ZIP 完整解压到普通本地目录（不要放 `Program Files`、网络盘或同步目录，也不要在压缩包内直接运行）。
2. 双击 `安装独立龙娘.cmd`。默认不需要管理员权限。

安装位置：

| 项目 | 默认路径 |
|---|---|
| 程序 | `%USERPROFILE%\.dsh-gpt-companion\app` |
| 个人数据（设置、语录、角色、账本） | `%USERPROFILE%\.dsh-gpt-companion\state` |
| 登录启动 | 当前用户计划任务 + `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` 快捷方式 |

只检查不安装：

```powershell
安装独立龙娘.cmd --check
```

升级：从 [Releases](https://github.com/1781005133/gpt-niang-dsh/releases) 下载并解压新版，再次运行 `安装独立龙娘.cmd`，个人设置与导入素材保留。`0.1.0-beta.10` 起，可以从右键菜单或包内的 `重启独立龙娘.cmd` 单独重启挂件，不会重启 DSH。

停用：运行 `停用独立龙娘.cmd`（停止程序、删除登录任务与快捷方式，**数据保留**）。

彻底删除：停用后删除 `%USERPROFILE%\.dsh-gpt-companion` 整个目录。

## DSH 桥接（可选，用于显示真实额度）

不安装桥接也可以使用角色、语录、图库、声音、音乐律动与桌面拖动，此时额度显示"暂不可用"。

启用条件：

1. 使用**桌面版** DSH（DeepSeek Harness），不是网页版；
2. 已启用 GPT 订阅接入插件（`dsh-codex-subscription`）；
3. 已有正常工作的 `dsh-gpt-companion-bridge` 时，直接继续使用；`beta.10` 桌面 ZIP 不附带、不更新桥接。

首次启用桥接时，按[独立桥接说明](../bridge/README.md)取得或构建单独的 `dsh-gpt-companion-bridge` 包，并使用**当前 DSH 版本自带的插件管理入口**安装到 `desktop` profile。桌面安装器不会操作 DSH 的 profile。

**不要**把 DSH 的 Cookie、token、`auth.json` 交给挂件——桥接只通过 DSH 已认证连接生成的本机快照，不复制凭据。

也可以完全不用 DSH：在设置里把来源切换为 **Codex**，指向本机 Codex 数据目录，走原版账本。

## 未验证事项

真实账号额度端到端、真实音频设备、多显示器与高 DPI、重启后自动恢复，均未充分实机验收。详见[验证记录](VALIDATION-REPORT.md)。
