# OverPitted 服务器（在线预测 / 排名 / 后台）

1.1.9 提供网页官方题库与赛后答案刷新，调整在线重复卡返还。普通、闪卡、稀有、史诗、珍藏、传奇分别返还 20、180、360、720、1,440、3,000 Pitcoins，原收据和收藏保持不变。一包 10 张 300 Pitcoins，一盒 10 包 3,000 Pitcoins。后台操作、数据迁移和接口见 [玩家资产与图片管理](../docs/server-assets.md)。

零框架依赖：只用 Node 内置 `http` + `cheerio`（抓官网）。数据存 `server-data/game.json`，带 `.bak` 备份与原子写。

## 本地跑

```bash
pnpm build            # 先出 dist/（服务器会托管它）
node server/start.mjs # 默认 http://127.0.0.1:5185
```

- 玩家端：`http://127.0.0.1:5185/?page=predict`
- 后台：`http://127.0.0.1:5185/admin`（首次启动会把管理员密钥写进 `server-data/admin-key.txt`）

## 部署到 Ubuntu

本地执行 `pnpm pack:server`，上传 `release/server/overpitted-ubuntu.tar.gz` 及对应 `.sha256` 校验文件。部署包包含服务端、已构建网页、卡图清单与部署文档，默认不带卡图。首次部署同时上传独立完整卡图包，并解压到同一新目录；已有服务器升级自动保留旧卡图，新增图片可用增量包更新。完整流程见 [卡图资源包](../docs/card-assets.md)。Windows 客户端、开发依赖、密钥或账号数据不在服务包内。

在服务器解压后的目录运行 `sudo bash server/deploy/install.sh`。脚本安装 Node.js 24 和 rsync，创建服务用户，把程序放到 `/opt/overpitted`、数据放到 `/var/lib/overpitted`，注册开机自启和异常重启，并检查 `/api/health`。默认监听 `127.0.0.1:5185`，通过 SSH 隧道测试。脚本不会更改防火墙或云安全组。

已有解析正确的域名、可用的 80/443 端口后，可运行 `sudo bash server/deploy/install.sh ovp.example.com your@email.example` 配置 Nginx 和 HTTPS。中国内地服务器的正式网站域名需完成适用的备案流程。

上传、测试、备份和后续配置见 [Ubuntu 部署步骤](../docs/ubuntu-deploy.md)。

卡图保存在 `/var/lib/overpitted/cards`，`/cards/*` 优先读取持久图库并兼容旧 `dist/cards`。自定义运行目录可设 `OVP_CARD_ASSETS_DIR`。升级前会按 SHA256 校验资源，缺图时补齐资源包后再安装。

## 接口

玩家：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/register` | `{name, password}` → `{token, user}`，昵称唯一 |
| POST | `/api/login` | 同上，登录 |
| POST | `/api/logout` | 注销当前 token |
| GET | `/api/state?season=2026` | 该赛季所有比赛 + 我的答案 + 排行榜 |
| POST | `/api/redeem` | 登录后提交 `{code}`，每个账号每码限一次；返回 `{ok, redemption, redemptionCoins}` |
| PUT | `/api/rounds/:id/entry` | 提交 `{revision, answers, boost}`，多选答案为数组，截止后 409 |

管理（`Authorization: Bearer <admin-key>`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/admin/f1/sync` | `{season, publish}` —— 抓官网赛程，自动生成 23 站、8 题（含领奖台多选） |
| POST | `/api/admin/f1/settle` | `{season}` —— 按官网成绩自动结算 |
| GET | `/api/admin/rounds` | 所有比赛与状态 |
| POST | `/api/admin/rounds` | 手工建比赛（`multi`、`optionPoints` 可选） |
| POST | `/api/admin/rounds/:id/publish` | 发布（截止时间必须在未来） |
| POST | `/api/admin/rounds/:id/settle` | 手工填答案结算 |
| GET | `/api/admin/users` | 玩家列表 |
| PUT | `/api/admin/users/:id` | `{revision, name}` 改名或 `{revision, disabled}` 封禁/解封 |
| POST | `/api/admin/users/:id/password` | `{revision, password}` 重置密码并注销全部会话 |
| DELETE | `/api/admin/users/:id` | `{revision, confirmName}` 删除该账号、答卷和会话，需精确匹配当前昵称 |
| GET | `/api/admin/redeem-codes` | 兑换码列表，仅含提示末位、奖励、状态、版本、有效期和领取次数 |
| POST | `/api/admin/redeem-codes` | `{label, amount, code?, maxUses?, expiresAt?}` 创建兑换码；完整兑换码仅在创建成功时返回 |
| PUT | `/api/admin/redeem-codes/:id` | `{revision, enabled}` 启用或停用；旧版本修改返回 409 |

## Pitcoins 兑换码

管理端名称为 1–80 字，奖励 `amount` 为 1–1000000 的整数；`maxUses` 可为 1–1000000 或留空不限，`expiresAt` 为未来时间的 ISO 字符串或 `null`。省略 `code` 时生成 96 位随机兑换码；自定义码规范化后需为 8–48 位英文字母或数字，输入不区分大小写，忽略空格与连字符。相同规范化内容不能重复创建。

数据库只保存兑换码摘要和末四位提示，完整兑换码仅在创建时返回一次。管理员需在创建成功后保存该码用于分发。玩家每个账号每码只能领取一次；停用、过期、总次数已用尽和重复领取均不增加余额。每分钟每账号最多尝试 10 次、每个来源地址最多尝试 20 次。

兑换奖励在独立 `redemptions` 账本中累计。`/api/state.redemptionCoins` 为当前账号累计兑换总额，`redemptions` 为最近 20 次记录 `{id, codeId, label, amount, at}`；匿名请求返回 `0` 和空数组。兑换不改变 `points`、预测答题积分或排行榜；奖励同步计入服务端在线余额，返回的 `economy` 包含可用余额、收藏和抽卡记录，同一账号多设备共享。

领取、总次数检查和奖励使用同一次写入事务，存盘失败不会消耗兑换次数或增加奖励。旧版数据库首次写入时补充兑换账本，已有账号、预测和赛果保持不变。

验证：`node --test scripts/redeem.test.mjs`，覆盖并发领取、次数上限、过期／停用、重启持久化、旧库兼容、限流和磁盘写入失败。

## 判分规则

- 单选：命中得对应 `optionPoints`，未指定时使用该题 `points`。
- 多选每个命中项获得其分值；有序领奖台还会对命中名次的选项翻倍。每场一个 `boost` 题目编号，该题积分再乘 2。
- 胡闹预测支持 `kind`、`presentation`、`multi`、`ordered`、`hint`、`optionPoints`、`optionChances`、`optionTeams`。后台有对应的可视化编辑表单。
- 排名仅包含 `source: hunao`（以及旧版未标注来源的自建比赛）。`official` 和旧版 `f1` 来源不计入排名。`/api/state.points` 为当前账号已结算的跨赛季胡闹积分。
- 截止前可反复修改（每次都覆盖上一次），截止后用服务器时间拒绝提交。
- 答案只在结算后写入 `result` 并下发，客户端提前拿不到。

## 定时同步（可选）

网页官方预测通过 `GET /f1/predict` 获取赛程，附加 `?gameday=23` 获取指定分站的问题、车手和公开答案。公开数据缓存 60 秒，获取失败时客户端沿用快照。官方 ×50 奖励保存在本机，不进入胡闹排行榜。以下旧版八题导入接口只处理 `source: f1`，不会覆盖自建题目。

```bash
crontab -e
*/10 * * * * curl -s -X POST http://127.0.0.1:5185/api/admin/f1/sync -H "Authorization: Bearer $(cat /var/lib/overpitted/admin-key.txt)" -H "Content-Type: application/json" -d '{"season":2026,"publish":true}'
*/10 * * * * curl -s -X POST http://127.0.0.1:5185/api/admin/f1/settle -H "Authorization: Bearer $(cat /var/lib/overpitted/admin-key.txt)" -H "Content-Type: application/json" -d '{"season":2026}'
```

## 和客户端的关系

客户端启动时读取随包 `client-config.json` 并自动连接；玩家只需注册或登录。客户端没有管理导航、管理员表单或服务器地址输入框，旧版手动保存的地址不会覆盖随包配置。你在浏览器进入 `/?page=admin` 管理，接口仍会校验管理员密钥。

公网 HTTPS 入口验证成功后，在本地执行 `pnpm client:server https://你的域名` 再打包客户端。服务器已经允许 `ovp://app` 源。连接配置为空的客户端可使用本地功能；注册、在线资产、胡闹预测和兑换需要已验证的服务端入口。
