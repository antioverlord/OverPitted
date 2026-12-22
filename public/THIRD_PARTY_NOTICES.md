# OverPitted 第三方声明

本声明列出 OverPitted 使用的软件、数据和素材。各项内容适用其各自的许可。

OverPitted 是非官方爱好者工具，与 Formula 1、FIA、车队、车手及 Topps 无官方隶属关系。商标、照片、新闻、卡面、字体和音视频的权利归相应权利人所有。

## 软件组件

| 组件 | 用途 | 上游许可与署名 |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) | Windows 桌面运行环境 | MIT，Copyright (c) Electron contributors，Copyright (c) 2013–2020 GitHub Inc. |
| Chromium 及 Electron 所含组件 | 网页渲染、媒体和运行时 | 分别适用各组件许可，全文见随包 `LICENSES.chromium.html`。 |
| [Vue](https://github.com/vuejs/core) | 应用界面 | MIT，Copyright (c) 2018-present, Yuxi (Evan) You。 |
| [Cheerio](https://github.com/cheeriojs/cheerio) | 公开网页数据解析 | MIT，Copyright (c) 2022 The Cheerio contributors。 |
| [hls.js](https://github.com/video-dev/hls.js) | HLS 播放 | Apache-2.0，Copyright (c) 2017 Dailymotion；其中来自 videojs-contrib-hls 的实现保留 Copyright (c) 2013–2015 Brightcove。 |
| [mpegts.js](https://github.com/xqq/mpegts.js) | HTTP-FLV / MPEG-TS 播放 | Apache-2.0，Copyright (C) 2021 magicxqq. All Rights Reserved.。该项目基于 bilibili/flv.js。 |
| [qrcode](https://github.com/soldair/node-qrcode) | B 站登录二维码生成 | MIT，Copyright (c) 2012 Ryan Day。 |

随包软件的版本和许可见 `THIRD_PARTY_LICENSES.txt`，Electron 许可见 `LICENSE`，Chromium 组件许可见 `LICENSES.chromium.html`。

## 数据、图片与外部服务

- **Formula 1**：赛历、成绩、车手与车队资料、头像、队徽、赛道图、赛道照片及部分背景纹理主要来自 [formula1.com](https://www.formula1.com/) 的公开页面与媒体资源。赛道照片的原文、图片地址和署名记录在 [赛道来源表](https://github.com/antioverlord/OverPitted/blob/main/plugins/circuit-photos.mjs)，应用介绍页提供对应来源入口。
- **F1 Predict**：官方预测读取 [F1 Predict](https://f1predict.formula1.com/) 公开题库和答案。OverPitted 的本地答卷、奖励与胡闹预测服务独立于该站点。
- **F1 名人堂**：世界冠军名单、冠军年份和照片来自 [Formula 1 Hall of Fame](https://www.formula1.com/en/drivers/hall-of-fame) 及其人物页面。人物资料来源、逐图来源和可用摄影署名保存在 `src/data/hall-of-fame.json`，图片权利归原摄影师及权利人所有。
- **F1 COSMOS**：新闻列表、正文和新闻图片通过 [F1 COSMOS](https://f1cosmos.com/zh/dashboard/news) 获取，保留新闻来源和原始报道入口；原始报道与图片仍归其作者和发布者所有。
- **Formula 1 Dashboard**：实时计时通过 [Formula 1 Dashboard](https://app.formula1dashboard.com/live-timing/) 展示，适用原站条款；其服务和数据可用性由原站决定。
- **F1 收藏卡面**：数字图鉴包含 Topps、Futera、Grid、ProTrac's 等 F1 卡片产品。来源包括厂商商品/发布页面与公开图片 CDN，以及 Grid Cards、GridGarage、Checklist Insider、PrintRun 等公开图文资料。逐张来源、人物、系列和卡号见 [卡片目录](https://github.com/antioverlord/OverPitted/blob/main/src/data/topps-cards.json) 与 [素材来源记录](https://github.com/antioverlord/OverPitted/blob/main/public/cards/topps/SOURCES.md)。相关卡面、美术、照片、商标和人物权利归各品牌、摄影师及相应权利人所有。
- **FastF1 车队配色数据**：历史车队配色参考 [FastF1](https://github.com/theOehrly/Fast-F1) 的 plotting constants，来源记录在 [配色表](https://github.com/antioverlord/OverPitted/blob/main/plugins/season-team-colors.json)。FastF1 使用 [MIT License](https://github.com/theOehrly/Fast-F1/blob/master/LICENSE)，Copyright (c) 2026 Philipp Schäfer。
- **直播来源**：播放器、聊天室和弹幕使用下列直播平台及用户选择的媒体来源，适用各平台服务条款。OverPitted 提供来源选择和播放界面，不授予直播内容的转播、下载或再分发权。

公开可访问的图片、数据或字体不因此成为开源素材。本声明没有授予 Formula 1、Topps、车队、新闻或其他第三方内容的额外使用权。卡片品质、Pitcoins 和抽取概率属于应用内玩法，不代表实体卡价值、印量或出卡概率。

## 撕包交互

Vue 撕包组件改写自 [chrisocling/card-pack-opening](https://github.com/chrisocling/card-pack-opening)，用于拖动撕封、彩虹喷出和卡片旋转落位。Copyright (c) 2026 chrisocling。完整 MIT 许可见随包 `THIRD_PARTY_LICENSES.txt` 和源码中的 `public/licenses/card-pack-opening.txt`。

## 字体与图标

- **直播平台图标**用于标识房间来源，图标与商标归各平台权利人所有。原始素材来自[企鹅体育](https://www.qie.tv/nextStatic/img/head/logo2.png)、[哔哩哔哩](https://www.bilibili.com/favicon.ico)、[斗鱼](https://www.douyu.com/favicon.ico)、[虎牙](https://www.huya.com/favicon.ico)、[腾讯体育](https://mat1.gtimg.com/sports/kbsweb/favicon.ico)、[抖音](https://p-pc-weboff.byteimg.com/tos-cn-i-9r5gewecjs/favicon.png)、[快手](https://static.yximgs.com/udata/pkg/WEB-LIVE/kwai_icon.8f6787d8.ico)、[Twitch](https://static.twitchcdn.net/assets/favicon-32-e29e246c157142c94346.png)、[Kick](https://kick.com/apple-icon.png)、[YouTube](https://www.gstatic.com/youtube/img/branding/favicon/favicon_96x96.png)。

- **circle-flags 圆形国旗**：日程与成绩页面使用 [HatScripts/circle-flags](https://github.com/HatScripts/circle-flags) 专为圆形设计的 SVG 图标（MIT），完整显示原始图形；固定版本及来源见 `public/flags/SOURCES.md`，原许可保存在 `public/flags/LICENSE.txt`，桌面发行包同时将全文收入 `THIRD_PARTY_LICENSES.txt`。
- **Noto Sans SC**：通过 `@fontsource/noto-sans-sc` 提供，署名 Google Inc.，适用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。该字体的原始许可随依赖许可一起提供。
- **Formula1 Regular / Bold / Black**：来源于 Formula 1 网站资源，用于拉丁文字、数字和图标字形。字体权利归相应权利人所有。
- **OverPitted 轮胎图标**：根据提供的轮胎视觉参考重建矢量形状，使用 OverPitted 字样与 OP 标记；字形来自项目中的 Formula1-Black。来源和生成记录见 [图标素材说明](https://github.com/antioverlord/OverPitted/blob/main/public/branding/SOURCES.md)。

## 音效

### 卡牌音效：Kenney Casino Audio，经 AsoulTappo 整理

开包、翻牌和卡片滑动录音来自 **Kenney** 的 [Casino Audio 1.1](https://kenney.nl/assets/casino-audio)，按 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 发布。OverPitted 使用 AsoulTappo 已调整响度并转码为 AAC 的文件，保留文件字节。

| 随包文件 | Kenney 原文件 | 用途 |
| --- | --- | --- |
| `pack-open.m4a` | `cards-pack-open-1.ogg` | 开包 |
| `flip-1.m4a` 至 `flip-4.m4a` | `card-place-1.ogg` 至 `card-place-4.ogg` | 翻牌 |
| `slide-1.m4a` 至 `slide-3.m4a` | `card-slide-1.ogg` 至 `card-slide-3.ogg` | 卡片滑动 |

对应文件的 CC0 来源由 [AsoulTappo 音效许可说明](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/assets/sfx/LICENSE.md) 标明。逐文件说明见 [卡牌音效来源](https://github.com/antioverlord/OverPitted/blob/main/src/assets/audio/gacha/SOURCES.md)。

### 界面音效：Joseph SARDIN / BigSoundBank

栏目切换使用 **Joseph SARDIN** 录制的 [Impact wrench #1（0964）](https://bigsoundbank.com/impact-wrench-1-s0964.html)，来源为 BigSoundBank，按 **CC0 1.0 / public-domain dedication** 提供。应用截取录音片段，进行单声道转换、淡入淡出和音量处理，作为进站换胎提示音。详细来源见 [界面音效说明](https://github.com/antioverlord/OverPitted/blob/main/src/assets/audio/SOURCES.md)。
