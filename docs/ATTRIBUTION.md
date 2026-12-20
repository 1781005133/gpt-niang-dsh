# 出处与署名

本项目是**适配层**，不是原创作品。龙娘挂件本体来自 T7moris 的 GPT-Niang 项目；本仓库的贡献是把它接到 DeepSeek Harness（DSH）上，并做必要的独立化改造。

## 上游

| 项目 | 内容 |
|---|---|
| 作者 | **T7moris**（及 GPT-Niang 贡献者） |
| 项目 | GPT-Niang |
| 发布页 | <https://github.com/T7moris/GPT-Niang/releases> |
| 基线版本 | `v1.4.0-beta.3`（Windows JavaScript 架构） |
| 基线提交 | `285cb464ebc700be640ecc6a7be4ca3a05ba5371` |
| 基线安装包 SHA256 | `83085ec3661e654fc06d731ba2b39880412752af11fc15cc637f9b4276e70aba` |
| 后续四项适配 | [GPT-Niang v1.4.0-beta.4](https://github.com/T7moris/GPT-Niang/releases/tag/v1.4.0-beta.4)，提交 `41e324e9f2a8fbd7a8a4348e5fff7275cbe267b6`，见 [Beta.4 移植说明](BETA4-PORT.md) |

请先到上游发布页了解原项目、查看更新与支持原作者。**本项目不代替上游，也不代表上游立场。**

## 本项目做了什么

仅限 DSH 适配与必要的独立化改造：

- **DSH 桥接插件**（`bridge/` 与 `shared/`）：新增代码。通过 DSH 已认证连接调用订阅只读接口，把额度与数值会话投影落成本机快照；不复制 Cookie/token，不另开监听端口，不绕过 DSH 授权。
- **宿主模式**：新增"跟随 DSH 窗口"与来源切换；保留原 Codex 来源与手动数据目录。
- **独立化**：改用独立包名、AppId、原生组件名、程序/数据目录、登录任务与快捷方式名，避免与任何已安装挂件冲突；默认不注册 Codex 插件、不使用上游更新源。
- **界面与可靠性修复**：例如气泡收起时同步撤下原生提示框、DSH 离线时不显示伪造额度、隐藏状态不查询额度。
- **验证**：补充了适配相关测试与分层验证记录，见[验证记录](VALIDATION-REPORT.md)。

原版功能（语录、图库、缩放、音效、真实 WASAPI 音乐律动、桌面/跟随、提醒、用量账本、更新与恢复）**保留**，未做删减。

## 上游许可

上游代码与文档为 **MIT**。完整文本在两处：

- 仓库根 [LICENSE](../LICENSE)：标准 MIT 文本，含上游与适配层版权行，GitHub 据此识别许可类型。
- [desktop/LICENSE](../desktop/LICENSE)：**与上游文件逐字节相同**，保持原样以免上游声明被无意改动。

两处均保留：

```text
Copyright (c) 2026 T7moris
Copyright (c) 2026 GPT-Niang contributors
```

按 MIT 要求，本仓库在分发中包含上述版权声明与许可文本。素材排除说明见根 [NOTICE](../NOTICE) 与下节，不写进 MIT 正文，以免许可文本被改动。

## 素材不适用 MIT

龙娘角色图片、派生图标**不属于 MIT 授权范围**：

- [角色素材声明](../desktop/assets/CHARACTER-NOTICE.txt)
- [生成说明](../desktop/assets/生成说明.md)
- [语录许可](../desktop/assets/quotes-LICENSE.txt)（其中 7 句来自 MeteorNOX 的小鲸鱼项目，MIT）

在维护者有权许可的范围内，这些素材可随本项目**非商业副本**展示与分发，但必须保留上述声明。**不得**用于商业产品、广告、周边销售、收费素材包，也**不得**把角色图单独抽出作为素材包分发。参考角色与第三方图像的权利归各自权利人。

如需商用，请自行取得相应授权，或替换为你有权使用的素材。

## 与上游、其他项目的关系

- 本仓库**不包含**上游的完整历史，只包含适配所需的代码与说明；上游的更新请从上游获取。
- 本项目**不依赖、不修改**小鲸鱼（DeepSeek-Balance-Whale-Widget）或其他已安装挂件。
- 本项目**非官方**，由适配者维护；上游作者不对本适配版负责。

## 如果你要再分发

1. 保留 [desktop/LICENSE](../desktop/LICENSE) 的完整 MIT 文本与上述版权行。
2. 保留角色素材声明、生成说明、语录许可。
3. 明确说明这是 **DSH 适配版**，并链接上游 <https://github.com/T7moris/GPT-Niang/releases>。
4. 不要声称得到上游作者背书。
