# 2026 Topps NOW Formula 1 卡面扩充

本页保留该批次导入时的历史来源与处理记录；当前图片、品质和完整目录见[总来源记录](SOURCES.md)。文中批次 JSON、原图及预览属于可清理的开发缓存，不作为发布附件；正式元数据与哈希保存在 `src/data/topps-cards.json` 和 `scripts/topps-image-manifest.json`。

核对日期：2026-12-07（Asia/Shanghai）。本批新增 **46 张**不同基础卡正面：33 张竖版、13 张横版。保留原始画幅，最长边缩至 1000 px，以 Pillow 13.0.0 编码为 WebP（quality=90, method=6）。没有裁切、重绘、添加签名或修改印刷文字。

发现与交叉核对来源为 [PrintRun Formula 1 索引](https://getprintrun.com/leagues/formula-1) 及其逐卡页面。原图来自该页面记录的 Topps 公共 Shopify CDN；官方商品页地址也逐张保存在卡片目录。Topps 商品页本次直接访问返回 403，因此以可访问的逐卡记录、对应公开原图和卡面印刷内容核对，不声称直接读取了被拒绝的商品页。所选 46 张正面均已通过四张联系表逐图目视核对。

该索引的 48 个条目中，排除 #55 Lightning McQueen 联名卡与 #61 Ugo Ugochukwu F3 卡。#35 不在索引中，没有创建缺失卡。车队采用实际卡面：例如 #60 Liam Lawson 卡面为 Oracle Red Bull Racing，覆盖索引误标的 Racing Bulls；多人卡保留全部人物和多队名称。

本批输出共 **13,289,886 字节**，最大单张 **357,814 字节**，全部严格小于 1,000,000 字节。原始下载单张也均小于 1,000,000 字节。输入和输出 SHA-256、尺寸和编码器版本见 `scripts/topps-image-manifest.json`，完整官方商品页及原图地址见 `src/data/topps-cards.json`。原图保存于本地 `.cache/topps-originals/`，不打入分发包。

导入当时的玩法分组（现已重分级）：31 张普通、12 张稀有、2 张史诗、1 张珍藏。品质仅为应用内收藏分类，不代表 Topps 出卡率、实体卡价格或印量。所有卡面、美术、照片、商标及人物权利归 Topps 和相应权利人所有。

| 卡号 | 人物 / 车队 | 导入时品质 | 核对页面 |
| --- | --- | --- | --- |
| 033 | Kimi Antonelli | rare | [记录](https://getprintrun.com/card/2026-f1-33-kimi-antonelli) |
| 034 | Lewis Hamilton | common | [记录](https://getprintrun.com/card/2026-f1-34-lewis-hamilton) |
| 036 | Arvid Lindblad | rare | [记录](https://getprintrun.com/card/2026-f1-36-arvid-lindblad) |
| 037 | McLaren Mastercard F1® Team | common | [记录](https://getprintrun.com/card/2026-f1-37-mclaren-mastercard-f1-team) |
| 038 | Lewis Hamilton | rare | [记录](https://getprintrun.com/card/2026-f1-38-lewis-hamilton) |
| 039 | Lewis Hamilton / George Russell / Lando Norris | common | [记录](https://getprintrun.com/card/2026-f1-39-lewis-hamilton-george-russell-lando-norris) |
| 040 | Alex Albon | common | [记录](https://getprintrun.com/card/2026-f1-40-alex-albon) |
| 041 | George Russell | common | [记录](https://getprintrun.com/card/2026-f1-41-george-russell) |
| 042 | George Russell | common | [记录](https://getprintrun.com/card/2026-f1-42-george-russell) |
| 043 | Max Verstappen | common | [记录](https://getprintrun.com/card/2026-f1-43-max-verstappen) |
| 044 | Charles Leclerc | epic | [记录](https://getprintrun.com/card/2026-f1-44-charles-leclerc) |
| 045 | George Russell | common | [记录](https://getprintrun.com/card/2026-f1-45-george-russell) |
| 046 | VISA Cash App RB Formula One™ Team | common | [记录](https://getprintrun.com/card/2026-f1-46-visa-cash-app-rb-formula-onetm-team) |
| 047 | McLaren Mastercard F1® Team | common | [记录](https://getprintrun.com/card/2026-f1-47-mclaren-mastercard-f1-team) |
| 048 | Kimi Antonelli | common | [记录](https://getprintrun.com/card/2026-f1-48-kimi-antonelli) |
| 049 | Max Verstappen | common | [记录](https://getprintrun.com/card/2026-f1-49-max-verstappen) |
| 050 | Isack Hadjar | common | [记录](https://getprintrun.com/card/2026-f1-50-isack-hadjar) |
| 051 | Lando Norris | rare | [记录](https://getprintrun.com/card/2026-f1-51-lando-norris) |
| 052 | Nico Hulkenberg | common | [记录](https://getprintrun.com/card/2026-f1-52-nico-hulkenberg) |
| 053 | Lando Norris | common | [记录](https://getprintrun.com/card/2026-f1-53-lando-norris) |
| 054 | Fernando Alonso | common | [记录](https://getprintrun.com/card/2026-f1-54-fernando-alonso) |
| 056 | Pierre Gasly | rare | [记录](https://getprintrun.com/card/2026-f1-56-pierre-gasly) |
| 057 | Kimi Antonelli | rare | [记录](https://getprintrun.com/card/2026-f1-57-kimi-antonelli) |
| 058 | Lando Norris | common | [记录](https://getprintrun.com/card/2026-f1-58-lando-norris) |
| 059 | Kimi Antonelli | common | [记录](https://getprintrun.com/card/2026-f1-59-kimi-antonelli) |
| 060 | Liam Lawson | common | [记录](https://getprintrun.com/card/2026-f1-60-liam-lawson) |
| 062 | George Russell | rare | [记录](https://getprintrun.com/card/2026-f1-62-george-russell) |
| 063 | Max Verstappen | common | [记录](https://getprintrun.com/card/2026-f1-63-max-verstappen) |
| 064 | Max Verstappen | rare | [记录](https://getprintrun.com/card/2026-f1-64-max-verstappen) |
| 065 | Lewis Hamilton | common | [记录](https://getprintrun.com/card/2026-f1-65-lewis-hamilton) |
| 066 | Arvid Lindblad | rare | [记录](https://getprintrun.com/card/2026-f1-66-arvid-lindblad) |
| 067 | Max Verstappen | common | [记录](https://getprintrun.com/card/2026-f1-67-max-verstappen) |
| 068 | Kimi Antonelli | common | [记录](https://getprintrun.com/card/2026-f1-68-kimi-antonelli) |
| 069 | Charles Leclerc | common | [记录](https://getprintrun.com/card/2026-f1-69-charles-leclerc) |
| 070 | Lewis Hamilton | common | [记录](https://getprintrun.com/card/2026-f1-70-lewis-hamilton) |
| 071 | Kimi Antonelli | skin | [记录](https://getprintrun.com/card/2026-f1-71-kimi-antonelli) |
| 072 | Kimi Antonelli / Max Verstappen / Lewis Hamilton | common | [记录](https://getprintrun.com/card/2026-f1-72-kimi-antonelli-max-verstappen-lewis-hamilton) |
| 073 | Sergio Pérez | rare | [记录](https://getprintrun.com/card/2026-f1-73-sergio-perez) |
| 074 | Mercedes-AMG PETRONAS Formula 1® Team | epic | [记录](https://getprintrun.com/card/2026-f1-74-mercedes-amg-petronas-formula-1-team) |
| 075 | Lando Norris | common | [记录](https://getprintrun.com/card/2026-f1-75-lando-norris) |
| 076 | Lewis Hamilton | rare | [记录](https://getprintrun.com/card/2026-f1-76-lewis-hamilton) |
| 077 | Max Verstappen | common | [记录](https://getprintrun.com/card/2026-f1-77-max-verstappen) |
| 078 | McLaren Mastercard F1® Team | common | [记录](https://getprintrun.com/card/2026-f1-78-mclaren-mastercard-f1-team) |
| 079 | Carlos Sainz | rare | [记录](https://getprintrun.com/card/2026-f1-79-carlos-sainz) |
| 080 | Kimi Antonelli | common | [记录](https://getprintrun.com/card/2026-f1-80-kimi-antonelli) |
| 081 | Scuderia Ferrari HP | common | [记录](https://getprintrun.com/card/2026-f1-81-scuderia-ferrari-hp) |
