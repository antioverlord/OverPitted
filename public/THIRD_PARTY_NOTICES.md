# OverPitted 第三方声明

本文件说明 OverPitted 使用的软件、数据、素材与参考项目。各项目和素材分别适用自己的许可；以下署名不改变其权利归属，也不为 OverPitted 整体指定许可证。

OverPitted 是非官方爱好者工具，与 Formula 1、FIA、车队、车手及 Topps 无官方隶属关系。商标、照片、新闻、卡面、字体和音视频的权利归相应权利人所有。

## 软件组件

直播工作台的画面优先布局、双路控制、收藏及弹幕交互参考 [Fy1ng/Fy1Sync](https://github.com/Fy1ng/Fy1Sync) 的产品设计。参考项目适用 GPL-3.0-or-later；本次未引入其代码或素材，播放器界面与公开直播协议适配独立实现。

| 组件 | 用途 | 上游许可与署名 |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) | Windows 桌面运行环境 | MIT；Copyright (c) Electron contributors；Copyright (c) 2013–2020 GitHub Inc. |
| Chromium 及 Electron 所含组件 | 网页渲染、媒体和运行时 | 分别适用各组件许可，全文见随包 `LICENSES.chromium.html`。 |
| [Vue](https://github.com/vuejs/core) | 应用界面 | MIT；Copyright (c) 2018-present, Yuxi (Evan) You。 |
| [Cheerio](https://github.com/cheeriojs/cheerio) | 公开网页数据解析 | MIT；Copyright (c) 2022 The Cheerio contributors。 |
| [hls.js](https://github.com/video-dev/hls.js) | HLS 播放 | Apache-2.0；Copyright (c) 2017 Dailymotion；其中来自 videojs-contrib-hls 的实现保留 Copyright (c) 2013–2015 Brightcove。 |
| [mpegts.js](https://github.com/xqq/mpegts.js) | HTTP-FLV / MPEG-TS 播放 | Apache-2.0；Copyright (C) 2021 magicxqq. All Rights Reserved.；该项目基于 bilibili/flv.js。 |

构建工具还包括 Vite、esbuild、electron-builder（MIT）和 TypeScript（Apache-2.0）。实际随包运行依赖的版本、版权与许可全文由打包工具汇入 `THIRD_PARTY_LICENSES.txt`；Electron 许可单独保存在 `LICENSE`，Chromium 组件许可保存在 `LICENSES.chromium.html`。这些文件应与本说明 `THIRD_PARTY_NOTICES.md` 一同保留，上表不替代许可全文。

## 数据、图片与外部服务

- **Formula 1**：赛历、成绩、车手与车队资料、头像、队徽、赛道图、赛道照片及部分背景纹理主要来自 [formula1.com](https://www.formula1.com/) 的公开页面与媒体资源。赛道照片的原文、图片地址和署名记录在 [赛道来源表](https://github.com/antioverlord/OverPitted/blob/main/plugins/circuit-photos.mjs)，应用介绍页提供对应来源入口。
- **F1 Predict**：官方预测读取 [F1 Predict](https://f1predict.formula1.com/) 公开题库和答案。OverPitted 的本地答卷、奖励与胡闹预测服务独立于该站点。
- **F1 名人堂**：世界冠军名单、冠军年份和照片来自 [Formula 1 Hall of Fame](https://www.formula1.com/en/drivers/hall-of-fame) 及其人物页面；应用根据人物经历编写原创中文生平，并非官网传记的全文翻译。人物资料来源、逐图来源和可用摄影署名保存在 `src/data/hall-of-fame.json`，图片权利归原摄影师及权利人所有。
- **F1 COSMOS**：新闻列表、正文和新闻图片通过 [F1 COSMOS](https://f1cosmos.com/zh/dashboard/news) 获取，保留新闻来源和原始报道入口；原始报道与图片仍归其作者和发布者所有。
- **Formula 1 Dashboard**：实时计时通过 [Formula 1 Dashboard](https://app.formula1dashboard.com/live-timing/) 展示，适用原站条款；其服务和数据可用性由原站决定。
- **F1 收藏卡面**：数字图鉴包含 Topps、Futera、Grid、ProTrac's 等 F1 卡片产品。来源包括厂商商品/发布页面与公开图片 CDN，以及 Grid Cards、GridGarage、Checklist Insider、PrintRun 等公开图文资料。逐张来源、人物、系列和卡号见 [卡片目录](https://github.com/antioverlord/OverPitted/blob/main/src/data/topps-cards.json) 与 [素材来源记录](https://github.com/antioverlord/OverPitted/blob/main/public/cards/topps/SOURCES.md)。相关卡面、美术、照片、商标和人物权利归各品牌、摄影师及相应权利人所有。
- **FastF1 车队配色数据**：历史车队配色参考 [FastF1](https://github.com/theOehrly/Fast-F1) 的 plotting constants，来源记录在 [配色表](https://github.com/antioverlord/OverPitted/blob/main/plugins/season-team-colors.json)。FastF1 使用 [MIT License](https://github.com/theOehrly/Fast-F1/blob/master/LICENSE)，Copyright (c) 2026 Philipp Schäfer。
- **直播来源**：企鹅体育、哔哩哔哩及用户自行添加的媒体或网页适用各自服务条款。OverPitted 提供来源选择和播放界面，不授予直播内容的转播、下载或再分发权。

公开可访问的图片、数据或字体不因此成为开源素材。本声明没有授予 Formula 1、Topps、车队、新闻或其他第三方内容的额外使用权。卡片品质、Pitcoins 和抽取概率属于应用内玩法，不代表实体卡价值、印量或出卡概率。

## 撕包交互参考

向右拖动撕封、彩虹喷出与卡片旋转落位的交互参考 [chrisocling/card-pack-opening](https://github.com/chrisocling/card-pack-opening)（MIT）。OverPitted 根据参考模板改写 Vue 撕包组件，实现自身的 F1 品牌卡包、十包收藏盒和逐包进度；保留 Copyright (c) 2026 chrisocling，完整 MIT 许可见 `licenses/card-pack-opening.txt`。卡面、音效及抽取规则沿用本项目各自的来源。

## 卡面光效参考

卡面分层反光、彩虹折射和鼠标跟随倾斜的视觉设计参考 Simey 的 [Pokemon Card, Holo Effect](https://codepen.io/simeydotme/pen/PrQKgo)、linxiang-webcraft 的 [Holographic card effect breakdown](https://codepen.io/linxiang-webcraft/pen/raWeJKy) 与 [Holographic card effect](https://codepen.io/linxiang-webcraft/pen/JobXpLO)。OverPitted 按自身六档品质实现 CSS 渐变材质及 Vue 弹簧交互，仅在点击打开卡片详情或抽取结果大图后启用鼠标跟随；未引入示例中的宝可梦图片、外部纹理或 jQuery 依赖。

## 字体与图标

- **circle-flags 圆形国旗**：日程与成绩页面使用 [HatScripts/circle-flags](https://github.com/HatScripts/circle-flags) 专为圆形设计的 SVG 图标（MIT），完整显示原始图形；固定版本及来源见 `public/flags/SOURCES.md`，原许可保存在 `public/flags/LICENSE.txt`，桌面发行包同时将全文收入 `THIRD_PARTY_LICENSES.txt`。
- **Noto Sans SC**：通过 `@fontsource/noto-sans-sc` 提供，署名 Google Inc.，适用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。该字体的原始许可随依赖许可一起提供。
- **Formula1 Regular / Bold / Black**：来源于 Formula 1 网站资源，用于拉丁文字、数字和图标字形。其权利归相应权利人所有；项目未提供可确认的自由再分发许可，不将这些字体归入上述 MIT、Apache 或 OFL 许可。
- **系统字体回退**：设备上的 Microsoft YaHei、PingFang 等字体受其自身许可约束，本项目不会因调用系统字体而授予字体使用权。
- **OverPitted 轮胎图标**：根据提供的轮胎视觉参考重建矢量形状，使用 OverPitted 字样与 OP 标记；字形来自项目中的 Formula1-Black。来源和生成记录见 [图标素材说明](https://github.com/antioverlord/OverPitted/blob/main/public/branding/SOURCES.md)。

## 音效

### 卡牌音效：Kenney Casino Audio，经 AsoulTappo 整理

开包、翻牌和卡片滑动录音来自 **Kenney** 的 [Casino Audio 1.1](https://kenney.nl/assets/casino-audio)，按 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 发布。OverPitted 使用 AsoulTappo 已调整响度并转码为 AAC 的文件，保留文件字节。

| 随包文件 | Kenney 原文件 | 用途 |
| --- | --- | --- |
| `pack-open.m4a` | `cards-pack-open-1.ogg` | 开包 |
| `flip-1.m4a` 至 `flip-4.m4a` | `card-place-1.ogg` 至 `card-place-4.ogg` | 翻牌 |
| `slide-1.m4a` 至 `slide-3.m4a` | `card-slide-1.ogg` 至 `card-slide-3.ogg` | 卡片滑动 |

对应文件的 CC0 来源由 [AsoulTappo 音效许可说明](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/assets/sfx/LICENSE.md) 标明。采用范围为上述 8 段卡牌录音，不包括该项目的《Quiet》音乐、人物语音、番茄钟提示音或人物美术。逐文件说明见 [卡牌音效来源](https://github.com/antioverlord/OverPitted/blob/main/src/assets/audio/gacha/SOURCES.md)。

### 界面音效：Joseph SARDIN / BigSoundBank

栏目切换使用 **Joseph SARDIN** 录制的 [Impact wrench #1（0964）](https://bigsoundbank.com/impact-wrench-1-s0964.html)，来源为 BigSoundBank，按 **CC0 1.0 / public-domain dedication** 提供。应用截取录音片段，进行单声道转换、淡入淡出和音量处理，作为进站换胎提示音。该素材不是 F1 赛事转播录音。详细来源见 [界面音效说明](https://github.com/antioverlord/OverPitted/blob/main/src/assets/audio/SOURCES.md)。

## 参考项目：LEN5010/AsoulTappo

**[AsoulTappo](https://github.com/LEN5010/AsoulTappo)** 是本项目抽卡交互和部分经济规则的参考来源，作者及贡献者为 LEN5010 与 AsoulTappo contributors。其代码按 [GNU GPL version 2（GPL-2.0）](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/LICENSE) 发布。

参考范围包括常驻共鸣的卡背展开、点击翻牌、依次揭晓、重点卡片展示，以及单抽消耗、保底和部分重复返还数值。交互参考固定于提交 `4dd558784b7e1aae537691ebb50b23e293eac3d7`：

- [RevealScene.vue](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/panel/RevealScene.vue)
- [RevealTile.vue](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/panel/RevealTile.vue)
- [RevealBands.vue](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/panel/RevealBands.vue)
- [opening.ts](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/photo/opening.ts)

OverPitted 根据交互与时序实现 F1 数字卡片界面，采用自己的固定概率和卡片品质映射；不将本项目的适配数值标作 AsoulTappo 当前规则。经济参考及适配关系见 [规则来源记录](https://github.com/antioverlord/OverPitted/blob/main/docs/asoultappo-resonance.json)。

上游代码的 GPL-2.0 与上述录音素材的 CC0 是不同许可。此处保留各自的来源与许可声明，不将 AsoulTappo 的代码许可改写为音效许可，也不据此为 OverPitted 整体指定许可证。
