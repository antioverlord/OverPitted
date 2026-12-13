# 2025 Topps Chrome Formula 1 扩充批次

本页保留该批次导入时的历史来源与处理记录；当前图片、品质和完整目录见[总来源记录](SOURCES.md)。文中批次 JSON、原图及预览属于可清理的开发缓存，不作为发布附件；正式元数据与哈希保存在 `src/data/topps-cards.json` 和 `scripts/topps-image-manifest.json`。

核对日期：2026-12-04。新增 30 张真实且不同的卡面，原有目录与资产未改动。

## 来源与核对

- 卡面图片与原始 CDN 地址来自 [Grid Cards UK 2025 Chrome 指南](https://gridcards.co.uk/blogs/collections/topps-f1-chrome-2025-checklist-and-guide)，每张具体地址保存在本批次 `cards.json` 的 `imageUrl`。图片包含 Topps 预览正面及指南展示的实卡正面；不包含产品包装、多个卡片拼图、卖家水印或新绘制卡面。
- 卡号、人物、车队及子系列对照 Topps 编制的完整 2025 Chrome 清单：原件可由 [Topps 官方清单索引](https://www.topps.com/pages/checklists) 查询，本次使用 [Steel City Collectibles 保存的原始清单 PDF](https://www.steelcitycollectibles.com/storage/pdf/product_checklists/2025-Topps-Chrome-Formula-1-Checklist.pdf)。保存为 `official-checklist-mirror.pdf`，共 21 页；已提取全表并渲染核对第 20 页的签字清单。
- [Topps 官方 2025 Chrome 产品页](https://www.topps.com/products/2025-topps-chrome%C2%AE-formula-1-hobby-box) 确认系列；官网直接下载可能存在访问限制。指南当前名为 2025 的 PDF 链接实际指向 2024，本批次没有使用该错误链接。
- 指南部分标题附近的图像不属于同一子系列，故以图中设计和 Topps 清单共同判定。例如 The Grid 为 TG-9/TG-4；大号 F1 75 图案卡为 LOGO-22/LOGO-9；黑金人像卡图中文字为 Vegas at Night，编号 VGS-5/VGS-3。

## 卡号映射

| 本地 ID | 卡号 | 人物 | 系列 / 实际展示版本 | 游戏分组 |
| --- | --- | --- | --- | --- |
| chrome-2025-7 | 7 | George Russell | Base · F1 Drivers | common |
| chrome-2025-20 | 20 | Gabriel Bortoleto | Base · F1 Drivers | common |
| chrome-2025-161-superfractor | 161 | Mario Andretti | Base · F1 Legends · Superfractor | uncommon |
| chrome-2025-158-superfractor | 158 | Michael Schumacher | Base · F1 Legends · Superfractor | uncommon |
| chrome-2025-191-superfractor | 191 | Lewis Hamilton | Base · On The Move · Superfractor | uncommon |
| chrome-2025-4-image-variation | 4 | Lewis Hamilton | F1 Drivers · Image Variation | uncommon |
| chrome-2025-14-image-variation | 14 | Oliver Bearman | F1 Drivers · Image Variation | uncommon |
| chrome-2025-sd-1-black | SD-1 | Kimi Antonelli | Speed Demons · Black Refractor | rare |
| chrome-2025-sd-7-superfractor | SD-7 | Alexander Albon | Speed Demons · Superfractor | rare |
| chrome-2025-hc-4-orange | HC-4 | Lando Norris | Helmet Collection · Orange Refractor | rare |
| chrome-2025-hc-1-gold | HC-1 | Kimi Antonelli | Helmet Collection · Gold Refractor | rare |
| chrome-2025-tg-9-superfractor | TG-9 | Carlos Sainz | The Grid · Superfractor | epic |
| chrome-2025-tg-4-superfractor | TG-4 | Lewis Hamilton | The Grid · Superfractor | epic |
| chrome-2025-logo-22-red | LOGO-22 | Franco Colapinto | F1 75th Anniversary Logo · Red Refractor | epic |
| chrome-2025-logo-9-red | LOGO-9 | Oscar Piastri | F1 75th Anniversary Logo · Red Refractor | epic |
| chrome-2025-vgs-5 | VGS-5 | Lando Norris | Vegas at Night | epic |
| chrome-2025-vgs-3 | VGS-3 | Kimi Antonelli | Vegas at Night | epic |
| chrome-2025-hlx-18 | HLX-18 | Carlos Sainz | Helix | skin |
| chrome-2025-hlx-13 | HLX-13 | Esteban Ocon | Helix | skin |
| chrome-2025-d75-8-gold | D75-8 | Kimi Antonelli | Diamond 75th Anniversary · Gold Mini-Diamond Refractor | skin |
| chrome-2025-dr-12 | DR-12 | Isack Hadjar | F1 Diamond Anniversary Relic Cards | skin |
| chrome-2025-dr-4 | DR-4 | Lewis Hamilton | F1 Diamond Anniversary Relic Cards | skin |
| chrome-2025-cac-pia-superfractor | CAC-PIA | Oscar Piastri | Chrome Autographs · Superfractor | legendary |
| chrome-2025-75a-4 | 75A-4 | George Russell | 1975 Speed Wheel Signatures | legendary |
| chrome-2025-75a-8 | 75A-8 | Pierre Gasly | 1975 Speed Wheel Signatures | legendary |
| chrome-2025-fut-had | FUT-HAD | Isack Hadjar | Futuro Chrome Autographs | legendary |
| chrome-2025-cms-rai | CMS-RAI | Kimi Räikkönen | Circuit Masters Signatures | legendary |
| chrome-2025-cms-mon-superfractor | CMS-MON | Juan Pablo Montoya | Circuit Masters Signatures · Superfractor | legendary |
| chrome-2025-oc-ham-superfractor | OC-HAM | Lewis Hamilton | On-Card Autographs · Superfractor | legendary |
| chrome-2025-oc-ham-red | OC-HAM | Lewis Hamilton | On-Card Autographs · Red Refractor | legendary |

## 处理与复现

所有源文件按卡片 ID 保存在 `.cache/topps-originals/{id}.ext`，输出本地 `public/cards/topps/chrome-2025-*.webp`。仅去除部分卡外展示背景并保持原始比例，最大边 1000 像素；不重绘、不添加签名、序号、闪光或虚构平行版本。原始画面中已有的实际卡面与烫金效果完整保留。Helix 横版卡记录 `orientation: landscape`。

处理固定使用 Pillow 13.0.0，RGB、LANCZOS、WebP quality=90、method=6。源图 SHA-256、输出 SHA-256、裁切坐标与输出尺寸记录于 `manifest.json`。`build-batch.py` 保存本批次的具体输入与元数据。通过现有导入脚本的 `validate_asset` 与 `import_card(... --originals ...)` 逐张确认完整复现，30 张全数通过。

预览仅使用分批 JPEG：`final-preview-0.jpg` 215,551 字节与 `final-preview-1.jpg` 218,931 字节，远低于 1 MB 上限；未将大原图传入图片查看工具。

传奇、珍藏等为游戏展示分组；不代表 Topps 官方稀有度、实体包抽取概率、实际印量或价格。图片上的签名与印量序号属于展示的实体卡设计；不产生实物兑换权益。对无清晰版别证据的 1975 Speed Wheel / Circuit Masters 签字图，仅记录已确认子系列，不推定平行版本。历史人物清单没有所属车队时，`team` 标注 F1 Legends，避免虚构车队归属。

Topps、F1、车队与原始图片相关权利归各自权利人所有。
