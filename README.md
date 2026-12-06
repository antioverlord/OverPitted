# OverPitted

面向 F1 爱好者的桌面面板，把新闻、比赛日程、历史数据、直播、实时计时、赛事预测和数字卡片收藏放在一起。提供 Windows x64 免安装客户端，也可自行部署网页与在线服务。

当前版本：**1.1.6** · [更新日志](CHANGELOG.md)

[下载客户端](https://github.com/antioverlord/OverPitted/releases) · [使用指南](docs/USER_GUIDE.md) · [部署说明](docs/ubuntu-deploy.md) · [第三方声明](public/THIRD_PARTY_NOTICES.md)

## 开始使用

1. 从 [Releases](https://github.com/antioverlord/OverPitted/releases) 下载 Windows x64 portable ZIP。玩家无需安装 Node.js 或开发工具。
2. **完整解压整个 ZIP，再打开其中的 `OverPitted.exe`。** 不能只复制 EXE，也不要直接在压缩包内运行。升级时先退出旧程序；已有本机存档继续使用原用户数据目录。
3. 从左侧选择功能，在设置页调整主题、声音和账户。

默认玩家包未配置在线服务器。哪些功能需要联网：

| 使用方式 | 可用内容 |
| --- | --- |
| 本地离线 | 内置卡面、本机收藏与抽卡、主题和声音，以及已随包提供或缓存的赛事资料。 |
| 连接内容来源 | 新闻、直播、实时计时，以及赛事数据和官方预测题库刷新。内置快照不代表实时赛况。 |
| 连接 OverPitted 在线服务 | 注册、登录、胡闹预测、在线资产、兑换码和排行榜。需要发布者提供已配置客户端，或使用运营者的服务端网页。 |

客户端没有手动填写服务器地址的入口。详细操作与常见问题见 [使用指南](docs/USER_GUIDE.md)。

## 1.1.6 更新

- **弹幕显示可调**：点击直播页“弹幕”，调整显示区域（顶部 25%、50%、75% 或全屏）、字体大小（14–40 px）、速度（0.5–2 倍）和不透明度（10%–100%）。数值即时生效，关闭软件后继续保留，也可恢复默认。
- **滚动和排布更稳定**：调速保持当前位置，暂停或缓冲时冻结弹幕；按画面大小和字号排布完整行，减少重叠和裁切。切回后台窗口时不再继续显示过期弹幕。
- **小窗设置更好操作**：全屏和桌面小窗共用显示偏好；极小窗口下可滚动访问设置，底部播放控制不再遮住滑条。

此前加入的双路独立音量与画质、直播间收藏和开播检测、置顶小窗、M3U 频道选择，以及数据图片预览、切年保留分站和统一页面标题继续保留，详见 [更新日志](CHANGELOG.md)。

![直播工作台：收藏侧栏与双路独立控制，尚未播放](docs/screenshots/live.jpg)

B 站/企鹅体育解析、弹幕与开播检测由桌面客户端提供；独立 Ubuntu 游戏服务未增加直播代理。弹幕跟随所选视频的暂停和延迟，可手动校准；本版不包含画面识别自动对齐。画质取决于平台实际开放的档位，自动开播检测仅在直播页可见时运行。

截图来自正式发布的 1.1.5 Windows 客户端；[查看全部 9 张截图与拍摄说明](docs/screenshots/README.md)。

## 主要功能

| 栏目 | 可以做什么 |
| --- | --- |
| 新闻 | 阅读 F1 COSMOS 新闻，筛选来源、翻页、查看正文和原始报道。 |
| 日程 | 查看赛季赛历、各场次安排、赛道当地时间与设备本地时间。 |
| 数据 | 查看积分榜、历史赛季和分站成绩，使用 H2H 对比两位车手。 |
| 介绍 | 浏览车手、车队与赛道资料、图片及生涯数据。 |
| 直播 | 同时观看主画面与数据流，调整独立延迟，添加自定义来源和频道列表。 |
| 实时 | 在桌面端打开 Formula 1 Dashboard 实时计时；网页版提供原站入口。 |
| 预测 | 参与使用公开题库的官方预测，或连接服务器参与胡闹预测。 |
| 抽卡 | 使用 Pitcoins 开包，收藏内置的 166 张 Topps 数字卡面，按赛季、品质和收藏状态筛选图鉴。 |
| 排名 | 查看服务器胡闹预测的赛季总榜和单场榜。 |
| 设置 | 切换主题、分别控制界面与卡面音效、管理在线账号和兑换码、同步数据及检查更新。 |

![赛季日程与比赛时间](docs/screenshots/schedule.jpg)

![数据与分站成绩](docs/screenshots/data.jpg)

### 预测、Pitcoins 与收藏

官方预测保存在本机，按公开答案结算本地奖励。胡闹预测由服务器发布题目、统一结算，真实账号的胡闹预测成绩计入排行榜。兑换奖励和管理员调整的余额不计入排行。

未登录时使用本地余额、收藏和内置卡池；登录后，在线余额、抽卡、保底与收藏由服务器保存。同一在线账号可在不同设备使用，本机存档不会自动导入在线账号，退出登录后仍可查看。

新建本地存档初始获得 10,000 Pitcoins，单抽消耗 160，十连消耗 1,600。内置卡池包含 2024–2026 年的 Chrome、Finest 和 NOW 卡面；在线卡池可由服务器管理员维护。Pitcoins 和卡片用于应用内娱乐与数字收藏，没有充值、交易或实体兑换功能。

![数字卡片抽取](docs/screenshots/gacha.jpg)

### 网页后台

管理员通过网页管理比赛、答案、用户、兑换码、Pitcoins、卡池和图片。比赛封面、题目和选项支持配图；在线玩家资产与上传图片均由服务器持久保存。Windows 玩家包只包含玩家功能。

## 本地开发

使用 Node.js 24 和 pnpm 12（项目固定为 pnpm 12.16.1）。

Windows 分发打包还需要可从命令行调用的 7-Zip（`7z`）。默认输出到项目上级目录；同版本再次打包时，可使用 `node scripts/distribute-win.mjs --output-root 其他已存在的输出目录` 指定项目外的新目录。

首次运行或打包桌面程序前，执行 `pnpm exec install-electron` 下载项目版本对应的 Electron 运行时；只构建网页或服务端时无需下载。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

开发页面默认为 `http://127.0.0.1:5184`。主要命令：

| 命令 | 用途 |
| --- | --- |
| `pnpm typecheck` | Vue / TypeScript 类型检查。 |
| `pnpm build` | 构建网页与管理端到 `dist/`。 |
| `pnpm build:desktop` | 构建玩家桌面页面到 `dist-desktop/`。 |
| `pnpm pack:win` | 构建 Windows x64 免安装玩家包与 SHA256 校验文件。 |
| `pnpm pack:server` | 构建 Ubuntu 部署包与 SHA256 校验文件。 |
| `pnpm sync` | 同步赛事数据快照。 |
| `pnpm sync:predict` | 同步公开预测题库。 |
| `pnpm test:live` | 检查直播频道、收藏、画质、弹幕及时间同步逻辑。 |
| `pnpm test:data` | 检查赛历状态、分站成绩及历史赛季资料。 |
| `pnpm test:server-assets` | 检查玩家资产、在线抽卡与预测图片功能。 |
| `pnpm test:gacha` | 检查抽卡、收藏和保底规则。 |

桌面程序使用 Electron；前端为 Vue 3、TypeScript 和 Vite；服务端使用 Node.js。源码中的数据快照和静态素材可直接用于构建，数据同步不是每次构建的前置步骤。

## 在线服务与部署

本地测试网页和管理端：

```sh
pnpm build
node server/start.mjs
```

打开 `http://127.0.0.1:5185/` 使用玩家网页，打开 `http://127.0.0.1:5185/admin` 进入管理端。管理员凭据由自己的服务端生成，具体操作见 [服务端说明](server/README.md)。

发布者应在确认服务器可访问后，设置公开连接地址再构建玩家包：

```sh
pnpm client:server https://ovp.example.com
pnpm pack:win
```

Ubuntu 部署包生成在 `release/server/overpitted-ubuntu.tar.gz`。部署、备份、账号与卡池管理见：

- [Ubuntu 部署](docs/ubuntu-deploy.md)
- [多人服务与账户](docs/multiplayer.md)
- [玩家资产、卡池与预测图片](docs/server-assets.md)
- [兑换码](docs/redeem-codes.md)

新闻、在线账号及后台需要相应服务端接口；仅把网页文件放到静态托管服务，不能提供完整在线功能。

## 参考项目与素材来源

新闻来自 [F1 COSMOS](https://f1cosmos.com/zh/dashboard/news)，赛历与赛事数据主要来自 [Formula 1](https://www.formula1.com/)，实时计时使用 [Formula 1 Dashboard](https://app.formula1dashboard.com/live-timing/)。内容可用性取决于来源站点、网络和直播状态。

直播工作台的画面优先布局、双路独立控制、收藏与弹幕交互参考 **[Fy1ng/Fy1Sync](https://github.com/Fy1ng/Fy1Sync)** 的产品设计。当前实现独立编写，未引入其代码或素材；详情见 [第三方声明](public/THIRD_PARTY_NOTICES.md)。

**抽卡交互与部分经济规则参考 [LEN5010/AsoulTappo](https://github.com/LEN5010/AsoulTappo)** 的常驻共鸣，包括卡背展开、点击翻牌、依次揭晓与重点卡片展示。其代码按 GPL-2.0 发布；本项目采用的 8 段卡牌录音源自 Kenney Casino Audio 的 CC0 素材，使用 AsoulTappo 整理的 AAC 文件。具体参考文件、固定提交与音效对应见 [第三方声明](public/THIRD_PARTY_NOTICES.md)。

赛事数据、新闻、Topps 卡面、车队与车手图像、字体和音效分别保留各自来源与权利归属。OverPitted 是非官方爱好者工具，与 Formula 1、FIA、车队、车手及 Topps 无官方隶属关系；公开源码不代表这些第三方素材获得统一的再分发授权。完整来源和许可见 [第三方声明](public/THIRD_PARTY_NOTICES.md)。
