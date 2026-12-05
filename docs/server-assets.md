# 当前 1.1.4 构建：玩家资产、卡池与预测图片

在浏览器打开 `/?page=admin`，使用服务器已有管理员密钥登录。

## 玩家 Pitcoins

「用户管理 → 调整 Pitcoins」支持增加、扣除和设置准确余额，填写调整原因后保存。表格分别显示预测积分和可用 Pitcoins，余额操作不改变排行榜。冲突时刷新用户列表后重试，不能扣成负数。

登录后的余额、抽卡扣款、重复卡返还、保底和收藏由服务端保存，可在多台设备间同步。单抽 160、十连 1600，概率及保底沿用现有规则。请求携带资产版本与唯一操作编号；重试同一次请求不会重复扣款。建议客户端与服务端同步更新到 1.1.4，以使用当前完整功能。

首次启用在线资产时，每个账户获得 10,000 初始 Pitcoins，并计入已有胡闹预测和兑换码奖励。旧版本本机收藏、官方预测奖励及本机消费记录继续保存在原设备，不自动导入在线账户，也不会被清除；退出账号后可查看本机存档。登录后的抽卡只使用在线余额。未连接或服务端不支持时不回退到本机余额。

## 卡池管理

「卡池管理 → 添加卡片」填写名称、车手、车队、系列、编号、品质、横竖方向及卡面。可上传不超过 2 MB 的 PNG、JPEG、WebP、GIF，或填写 HTTPS 图片地址。保存后进入在线卡池，玩家在抽卡页刷新即可取得最新卡池。

点击已有卡片可以改名、换图或停用。停用仅停止参与在线抽取，已有收藏继续可见；每个品质至少保留一张可抽卡片。已有卡片品质锁定，避免历史重复卡返还规则变化；不同品质请新增卡片。

## 预测图片

「比赛管理」可设置比赛封面、题目配图和各选项图片。未指定图片时仍显示默认赛车/车手/车队素材。已有答卷或已结算的比赛可保存图片修改，不会修改选项、分数、答案或原有答卷。图片上传中不能切换比赛或保存。

## 数据与升级

资产、卡池编辑与预测设置在数据目录的 `game.json` 中；上传图片在同一数据目录的 `media/` 中。备份整个 `/var/lib/overpitted`，不要只备份 JSON。部署程序不会覆盖这些文件。公开图片不能存放密码、账号记录或私人资料。

新版 Nginx 配置将主站 `client_max_body_size` 设为 `3m`，以容纳 2 MB 图片的 JSON 编码。如果服务器已有 HTTPS 配置，请在现有 OverPitted `location /` 块把该项改为 `3m`，执行 `sudo nginx -t && sudo systemctl reload nginx`，保留原有证书配置。没有 Nginx、使用 SSH 隧道测试时无需修改。

接口：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/cards` | 公开完整卡池及启用状态 |
| GET | `/api/economy` | 当前登录账户资产 |
| POST | `/api/gacha/draw` | `{revision,count,requestId}` 在线抽卡 |
| POST | `/api/admin/users/:id/pitcoins` | `{revision,mode,amount,reason,requestId}` 管理余额 |
| GET / POST | `/api/admin/cards` | 查询 / 新增卡片 |
| PUT | `/api/admin/cards/:id` | 按卡池 revision 编辑卡片 |
| POST | `/api/admin/media` | `{dataUrl}` 上传图片，返回持久图片 URL |
| PUT | `/api/admin/rounds/:id/images` | `{revision,title?,image,questions:[{id,image,optionImages}]}` 仅编辑图片 |

所有 `/api/admin/*` 仍要求管理员密钥；图片读取和卡池读取不要求登录。`/api/state` 增加当前账户 `economy`，匿名为 `null`。余额字段为 `coins`，资产版本为 `revision`，`gacha` 保存收藏与抽卡统计。管理员列表仅公开各玩家资产版本和余额，不包含登录凭据。
