# 内容许可：CC BY 4.0

本仓库的**应用代码**采用根目录 [`LICENSE`](LICENSE) 中的 MIT License。  
本文件说明**内容与素材**的许可；两者范围不同，请分开理解。

## 适用范围

除代码、第三方组件外，以下内容由本项目作者创作或提供，按 **Creative Commons Attribution 4.0 International（CC BY 4.0）** 许可：

- 演示题库：`public/data/discrete.json`、`public/data/software.json`、`public/data/java.json`、`public/data/os.json` 中的题干、选项、答案、解析、来源说明与章节说明；
- 文档与说明文字：`README.md`、本文件、`docs/` 下由本项目作者撰写的文档（如有）；
- 项目使用的视觉素材：`public/sp/`（SP 角色、物件与相关图标）、`public/icons/`、`public/favicon.*`、`assets/logo.png`、`desktop/build/icon*.ico`，以及由这些素材生成的 Android 图标 / 启动图（`android/app/src/main/res/`、`android/app/src/sp/res/`）。这些图片由本项目使用 ChatGPT 生成，或由生成素材进一步裁切/缩放得到。

> 说明：上句中的“视觉素材”以本仓库实际包含的文件为准。第三方依赖（见 `package-lock.json`、Android Gradle 依赖）不在此许可范围内，适用其各自许可证。

## 你可以做什么

在遵守 CC BY 4.0 的前提下，你可以：

- 复制、转载、再分发这些内容；
- 修改、改编、翻译题库或素材，用于商业或非商业目的；
- 将内容用于教学、学习、研究或其他项目。

## 署名要求

使用时请以合理方式注明来源，例如：

> 内容来自「拾分 · 考试背记（开源演示题库版）」（作者：CHILIN），依 CC BY 4.0 许可使用；原仓库：https://github.com/clin521422-sudo/shifen 。  
> 如做了修改，请同时注明已修改。（若仓库地址变更，请以实际地址为准并更新本示例。）

CC BY 4.0 的完整条款与官方说明：

- 人类可读摘要：<https://creativecommons.org/licenses/by/4.0/>
- 法律文本：<https://creativecommons.org/licenses/by/4.0/legalcode>

如本文件与 CC BY 4.0 官方文本存在不一致，以官方文本为准。

## 演示题库与图片可替换

- 这些演示题目是**作者自拟的示例内容**，不是真实考试题库，也不保证覆盖任何课程或考试范围；仅用于展示应用功能。
- 图片素材为演示与界面需要而加入，**可以整体替换**为其他自绘、已获授权或 ChatGPT 生成的素材。替换后请同步更新本文件中的范围说明、README 的素材说明，并确认新素材的授权允许随仓库分发。
- 如果你把演示题库替换为自有题库：请确保你拥有该题库的版权或分发权；如题库来自课程、教材、试卷、他人的笔记或未获授权的资料，不要直接提交到公开仓库。

## 与代码许可的边界

- 应用源码（`src/`、`server.mjs`、`scripts/`、`android/` 与 `desktop/` 中的程序代码等）适用 MIT License（见 [`LICENSE`](LICENSE)）。
- 题库 JSON、文档与上述视觉素材适用本文件的 CC BY 4.0。
- 第三方依赖适用其自身许可证；本项目无法也不代为重新许可第三方内容。
- 应用名称、标识等如涉及商标性使用，不在 CC BY 4.0 的许可范围内；请勿暗示原作者对衍生项目提供背书。

## 免责声明

本仓库按“现状”提供，不附带任何明示或默示担保。演示题目的答案与解析为示例性质，可能存在错误或遗漏，不应作为考试、教学或专业决策的唯一依据。详细免责声明见 [`README.md`](README.md) 与 [`LICENSE`](LICENSE)。
