# Topps 卡面来源与导入记录

核对日期：2026-12-07。当前卡池共 **212 张真实 Topps F1 卡面**：18 张 2024 Chrome、30 张 2025 Chrome、19 张 2026 Chrome、62 张 2024 Finest、33 张 2024 NOW、4 张 2025 NOW，以及新增的 46 张 2026 NOW。原有 166 张卡的收藏 ID、元数据和图片字节全部保留。

新增批次来源分别见 [2026 NOW](SOURCES-NOW-2026.md)、[2026 Chrome](SOURCES-CHROME-2026.md)、[2025 Chrome](SOURCES-CHROME-2025.md)、[2024 NOW](SOURCES-NOW-2024.md)、[2024 Finest](SOURCES-FINEST-2024.md)、[2024 高清替换](SOURCES-HIRES-2024.md)。完整卡池包含 166 张竖版和 46 张横版，横版统一在图鉴末尾显示。所有卡图本地保存，合计 35,661,788 字节，单张最大 357,814 字节；每张卡图严格小于 1,000,000 字节。每批审核使用最多 12 张卡的 JPEG 联系表，严格小于 700 KiB，不向对话上传原始大图。

`src/data/topps-cards.json` 为完整目录，每张记录卡名、人物、所属车队、系列、真实卡号、原始图片地址与来源页面。`image` 指向随应用打包的本地 WebP，使用卡池不需要访问图片网站。

## 首批 2024 Topps Chrome Formula 1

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

## 首批 Topps NOW Formula 1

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

仅去除 NOW 原图的透明留白及外围投影、按比例缩小、转为 WebP；没有重绘卡面、替换照片、添加签名或伪造编号。Chrome 图片不裁切；横版卡面保留横版比例。车队按卡面及其所属年份记录，包括 Schumacher 卡面的 Benetton、Mansell 卡面的 Williams、2024 Hamilton 卡面的 Mercedes。

目录与原始图像/输出文件的 SHA-256、裁切坐标、输出尺寸、编码器版本保存在 `scripts/topps-image-manifest.json`。脚本仅接受匹配清单校验值的输入，避免来源变化后静默替换卡面。

需要 Python 3.10+ 和 Pillow 13.0.0（`python -m pip install Pillow==13.0.0`）。在项目根目录运行：

```powershell
# 完全离线，校验现有 212 张卡面
python scripts/import-topps-cards.py --verify-only

# 分批生成预览，每张 JPEG 不超过 700 KiB，每批最多 12 张卡
python scripts/preview-topps-cards.py

# 下载缺失图片，或用 --refresh 重新下载所有图片
python scripts/import-topps-cards.py

# 从保存的、以 CARD_ID.extension 命名的原图精确重建
python scripts/import-topps-cards.py --refresh --originals .cache/topps-originals
```

已保存原图放在开发工作区的 `.cache/topps-originals/`；它们不参与应用运行。源站不可访问或返回不同编码内容时，使用 `--originals`；图片来源更新须先人工核对，再更新清单。导入脚本不创建游戏存档。

## 游戏稀有度

普通 / 稀有 / 史诗 / 闪卡 / 珍藏 / 传奇是本项目用于玩法的分组，按用户指定的品质顺序设置固定基础权重 80% / 12% / 5% / 2.5% / 0.4% / 0.1%。已有收藏不改变概率，珍藏与传奇分别设 200 / 400 抽保底。抽取消耗和普通、闪卡、稀有、史诗的分解参考 AsoulTappo；原始配置与当前覆盖记录见 `docs/asoultappo-resonance.json`。它们与实体卡包概率、卡片价格、实际印量无对应关系。Topps、F1、车队及卡面图片的相关权利归各自权利人所有。
