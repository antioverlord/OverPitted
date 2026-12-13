# Topps 卡面扩充记录

## 2026-12-08：GridGarage 全清单与分级调整

图鉴扩至10,468张，均有可用卡图，覆盖64个产品系列；6,220条缺图记录已从发布目录删除，后续导入仅收录已验证卡图。116张旧图升级，原212个收藏ID保留。全部在用图片小于1 MB，分级和默认概率改为依据实际卡种、编号和2024 Chrome Hobby公开出率。范围、源站缺口和验证方法见[导入记录](gridgarage-import.md)，概率依据见[分级说明](gacha-realism.md)。

## 2026-12-07：212 张卡面与品牌卡背

新增 46 张 2026 Topps NOW Formula 1 卡面，卡池从 166 张增至 212 张。新卡包含 33 张竖版、13 张横版；原有 166 张卡的 ID、元数据和图片字节均保持不变，旧收藏可继续使用。

图片来自公开 Topps Shopify CDN，经 [PrintRun F1 索引](https://getprintrun.com/leagues/formula-1) 逐卡产品记录核对，并保留官方商品页、原图地址及输入/输出 SHA-256。来源与选择范围见 [2026 NOW 记录](../public/cards/topps/SOURCES-NOW-2026.md)。本批仅缩小与 WebP 编码，没有重绘卡面或添加编号。全池图片合计 35,661,788 字节，最大单张 357,814 字节，全部小于 1 MB（1,000,000 字节）。

开包飞出卡与点击翻牌共用 `CardBack.vue`。卡背采用已有 OverPitted 轮胎 SVG 图标，配合粉银边框、赛道线条和方格旗纹样；所有元素本地提供，无需网络图片。

当时已验证：212 张图片完整解码、方向、唯一性与清单哈希；166 张旧卡元数据和字节保留；4 张新增卡面联系表全部目视核对。临时验证报告曾生成于 `.cache/cards-expansion-20261207/verified/verification.json`，缓存可清理；现行目录及图片可通过下述工具重新校验。

## 历史记录：147 张真实卡面

2026-12-04 将卡池从 24 张扩充到 147 张，新增 123 张。原有 24 张卡的 ID、元数据和图片字节全部保留，收藏、余额与保底存档不做重置。

| 系列 | 本次新增 | 总数 |
| --- | ---: | ---: |
| 2024 Topps Chrome | 0 | 18 |
| 2025 Topps Chrome | 30 | 30 |
| 2024 Topps Finest | 62 | 62 |
| 2024 Topps NOW | 31 | 33 |
| 2025 Topps NOW | 0 | 4 |
| 合计 | 123 | 147 |

新增内容包含 2025 Chrome 头盔、Speed Demons、The Grid、Vegas at Night、Helix、签字与纪念插卡；Finest 车手和历史人物卡；2024 NOW 首胜、主场、冠军与车队时刻。新增舒马赫、塞纳、普罗斯特、曼塞尔、莱科宁等中文搜索别名。

147 张均为不同图片，120 张竖版、27 张横版。横版仍在图鉴末尾从新行开始，支持系列、稀有度和收藏状态筛选。卡片按已有六档玩法分组，游戏概率与实体卡价值、发行量无对应关系。

来源分别记录在 [Chrome 2025](../public/cards/topps/SOURCES-CHROME-2025.md)、[NOW 2024](../public/cards/topps/SOURCES-NOW-2024.md)、[Finest 2024](../public/cards/topps/SOURCES-FINEST-2024.md)。每张卡的原始图片地址、来源页面和卡号见 `src/data/topps-cards.json`，输入和输出 SHA-256 见 `scripts/topps-image-manifest.json`。

图片随桌面包离线保存，合计 18,511,344 字节，单张最大 309,006 字节。原图只在本地处理，审查分为最多 12 张卡一组的 JPEG 联系表；完整卡池共 13 份预览，最大 403,430 字节，均低于 700 KiB，并远低于 1 MiB 的图片输入上限。

验证工具：

- `scripts/import-topps-cards.py --verify-only`：147 张文件校验通过。
- `scripts/preview-topps-cards.py --baseline .cache/card-expansion/baseline-24.json`：147 张完整解码、横竖方向、元数据、重复图片和旧 24 张兼容校验通过。
- `node --test scripts/gacha.test.mjs`：19 项抽卡与卡池测试通过。
- `node scripts/smoke-desktop.mjs scripts/smoke-gacha.cjs`：隔离档案验证扩充卡池、旧收藏、抽取、保底与全部横卡。
- `node scripts/smoke-desktop.mjs scripts/smoke-interface.cjs --collection-only`：普通与紧凑窗口、深浅主题中的图鉴滚动和搜索。

最终桌面包实机检查结果：抽卡专项 9/9、图鉴专项 20/20 通过。全部 147 张图片可解码，27 张横版卡在末尾按原始方向展示；旧 24 张收藏、消费与保底记录重载后保持原值；周冠宇与塞纳中文搜索、各系列筛选正常，无可见缺图或未处理渲染错误。

上述历史测试使用 `release/OverPitted/OverPitted.exe` 及独立档案，不在玩家存档中抽卡。当前玩家分发使用版本化的 Windows 便携包，详见[多人服务器与客户端分发](multiplayer.md)；历史测试截图、报告及基线缓存不要求保留，重跑涉及历史基线的检查需另行准备相应数据。
