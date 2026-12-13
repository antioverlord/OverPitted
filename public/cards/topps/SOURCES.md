# F1 卡面来源与导入记录

更新日期：2026-12-08。当前图鉴共 **10,468 张有已验证卡图的 F1 卡片**，覆盖 1991–2026 年、64 个产品系列，包含 Topps、Futera、Grid、ProTrac's 等来源。通过 [GridGarage 清单](https://www.gridgarage.co/zh/checklists) 扩充目录，并保留原有 212 个收藏 ID；116 张旧图升级为同款更高清原图。完整范围与排除项见[导入记录](../../../docs/gridgarage-import.md)，逐张原始图片 URL、来源页、卡号及版本见 `src/data/topps-cards.json`，图片哈希与尺寸见 `scripts/topps-image-manifest.json`。

所有在用卡图本地保存、每张小于 1,000,000 字节，支持离线展示。原有 Topps 批次的来源记录见 [2026 NOW](SOURCES-NOW-2026.md)、[2026 Chrome](SOURCES-CHROME-2026.md)、[2025 Chrome](SOURCES-CHROME-2025.md)、[2024 NOW](SOURCES-NOW-2024.md)、[2024 Finest](SOURCES-FINEST-2024.md)及[2024 高清替换](SOURCES-HIRES-2024.md)。这些批次文档保留导入当时的处理与审核信息，当前卡池、品质和图片数据以正式目录及清单为准。

`src/data/topps-cards.json` 为完整目录，每张记录卡名、人物、所属车队、系列、真实卡号、原始图片地址与来源页面。`image` 指向随应用打包的本地 WebP，使用卡池不需要访问图片网站。

## 历史来源：首批 2024 Topps Chrome Formula 1

18 张卡面来自 [Grid Cards UK 的 2024 Chrome 图文指南](https://gridcards.co.uk/blogs/collections/topps-f1-chrome-2024-checklist-and-guide)。该指南展示的 Topps 预览卡面保存在其公开 Shopify 图片 CDN；具体含版本参数的原图地址逐张保留在目录中。预览图包含基础卡、平行卡、插入卡和签字卡设计。

卡号与系列对照 [Topps 官方产品介绍](https://www.topps.com/pages/2024-topps-chrome-formula-1)、[Topps 官方清单 PDF](https://www.topps.com/media/amasty/amfile/attach/Gl7cNB3DyuXugPLzrfosXAxdxb3g2o5Z.pdf) 及上述指南。官方 PDF 的直接下载有访问限制；可检索到的官方逐页清单确认卡号。F1 Legends 人物卡另对照 [Michael Schumacher #187](https://www.tcdb.com/ViewCard.cfm/sid/461498/cid/26781945/2024-Topps-Chrome-Formula-1-187-Michael-Schumacher) 与 [Nigel Mansell #189](https://www.tcdb.com/ViewCard.cfm/sid/461498/cid/26781947/ViewCard) 的正面及背面资料。

| 卡号 | 卡面人物 | 子系列 / 版本 |
| --- | --- | --- |
| 6 | Lewis Hamilton | F1 Drivers · Aqua Sonar Refractor |
| 7 | Lando Norris | F1 Drivers |
| 165 | Lewis Hamilton | Grand Prix Driver of the Day |
| 187 | Michael Schumacher | F1 Legends |
| 189 | Nigel Mansell | F1 Legends |
| RECH-19 | Alexander Albon | Recharged |
| SD-2 | Sergio Perez | Speed Demons |
| SD-18 | Daniel Ricciardo | Speed Demons |
| HC-6 | Lewis Hamilton | Helmet Collection |
| HC-1 | Max Verstappen | Helmet Collection |
| F1A-13 | Valtteri Bottas | F1 Armour |
| TG-1 | Max Verstappen | The Grid |
| TG-3 | Charles Leclerc | The Grid |
| US-11 | Fernando Alonso | Ultrasonic |
| US-3 | Charles Leclerc | Ultrasonic |
| 1954-ALO | Fernando Alonso | 1954 Topps Signatures |
| CMS-NOR | Lando Norris | Circuit Masters Signatures |
| CMS-HAM | Lewis Hamilton | Circuit Masters Signatures |

## 历史来源：首批 Topps NOW Formula 1

6 张 NOW 卡面来自各自 Topps 官方商品页，单张图片地址从官方页面的图片元素读取。人物、赛季、卡号及相关时刻与商品页核对：

| 赛季 / 卡号 | 人物 | 官方来源 |
| --- | --- | --- |
| 2024 / 011 | Zhou Guanyu | [首位在主场参赛的中国车手](https://www.topps.com/products/zhou-guanyu-first-chinese-driver-to-race-on-home-soil-2024-formula-1-reg-topps-now-reg-card-11-pr-5499) |
| 2024 / 012 | Lando Norris | [F1 首胜](https://www.topps.com/products/lando-norris-secures-first-victory-in-formula-1-reg-2024-formula-1-reg-topps-now-reg-card-12-pr-9343) |
| 2025 / 016 | Gabriel Bortoleto | [2025 NOW #16](https://www.topps.com/products/gabriel-bortoleto-2025-formula-1%C2%AE-topps-now%C2%AE-card-16) |
| 2025 / 017 | Liam Lawson | [2025 NOW #17](https://www.topps.com/products/liam-lawson-2025-formula-1%C2%AE-topps-now%C2%AE-card-17) |
| 2025 / 019 | Oliver Bearman | [2025 NOW #19](https://www.topps.com/products/oliver-bearman-2025-formula-1%C2%AE-topps-now%C2%AE-card-19) |
| 2025 / 052 | Oscar Piastri | [澳大利亚车手单季最多胜场](https://www.topps.com/products/oscar-piastri-2025-formula-1%C2%AE-topps-now%C2%AE-card-52) |

Piastri 使用上述商品页导出的基础卡正面 `e1e73fcec9e919e68fd4e0a4eff7bec1b0c6429f-750x1050.jpg`。官方图片接口虽以 `.jpg` 结尾，实际返回 AVIF；已按实际内容解码。该卡面没有红、黑、橙、金平行卡的限量序号。Topps 图片接口可能拒绝脚本下载，可使用已保存的浏览器原图复现。

## 图像处理与复现

早期 Topps 批次仅去除部分 NOW 原图的透明留白及外围投影、按比例缩小并转 WebP；没有重绘卡面、替换照片、添加签名或伪造编号。Chrome 图片不裁切，横版保留原比例。2026-12-08 的 GridGarage 批次处理方式见[导入记录](../../../docs/gridgarage-import.md)。

目录与原始图像/输出文件的 SHA-256、裁切坐标、输出尺寸、编码器版本保存在 `scripts/topps-image-manifest.json`。脚本仅接受匹配清单校验值的输入，避免来源变化后静默替换卡面。

需要 Python 3.10+ 和 Pillow 13.0.0（`python -m pip install Pillow==13.0.0`）。在项目根目录运行：

```powershell
# 完全离线，校验正式目录中的全部卡面
python scripts/import-topps-cards.py --verify-only

# 分批生成预览，每张 JPEG 不超过 700 KiB，每批最多 12 张卡
python scripts/preview-topps-cards.py

# 下载缺失图片，或用 --refresh 重新下载所有图片
python scripts/import-topps-cards.py

# 从保存的、以 CARD_ID.extension 命名的原图精确重建
python scripts/import-topps-cards.py --refresh --originals .cache/topps-originals
```

导入时原图缓存在 `.cache/topps-originals/`，不参与应用运行，也不随源码或用户包分发。缓存可以清理；`--originals` 只适用于自行保留了相应原图的工作区。没有原图时需重新下载，源站变更或不可访问可能导致精确重建失败，但不影响已发布本地 WebP 的离线使用与校验。图片来源更新须先人工核对，再更新清单。导入脚本不创建游戏存档。

## 游戏稀有度

六档品质是应用分组，依据实际卡种、明确编号及已核实资料分类。默认概率为普通 75.17%、闪卡 9.67%、稀有 11.45%、史诗 2.27%、珍藏 1.34%、传奇 0.10%，同档内等概率，默认保底关闭；已保存的在线配置保持有效。校准来源、局限、历史兼容及价格见[分级与概率说明](../../../docs/gacha-realism.md)。这些数字不代表所有实体产品的统一出率或交易价值。卡面、美术、照片及商标的相关权利归各自权利人所有。
