# 2026 Topps Chrome Formula 1 高分辨率图库批次

本页保留该批次导入时的历史来源与处理记录；当前图片、品质和完整目录见[总来源记录](SOURCES.md)。文中批次 JSON、原图及预览属于可清理的开发缓存，不作为发布附件；正式元数据与哈希保存在 `src/data/topps-cards.json` 和 `scripts/topps-image-manifest.json`。

核对日期：2026-12-04。新增 19 张不同的完整单卡正面，其中 9 张直接来自 Topps 官方发布页，10 张来自该系列的公开预览指南。此批次覆盖已核验图库中的单卡正面，不代表收齐 2026 官方清单，也不代表 Mega 实体盒的专属出卡范围。

## 官方来源

用户指定的 [2026 Chrome Mega Box 商品页](https://www.topps.com/products/2026-topps-chrome-formula-1%C2%AE-mega-box) 直接访问返回限制页面。本批次没有将其他格式卡片误称为 Mega 专属卡，而是采用能直接核验的同一 2026 Chrome 系列资料：

- [Topps 官方 2026 Chrome Hobby 发布页](https://launches.topps.com/en-US/launch/2026-topps-chromer-formula-1r-hobby-box/login)，保存为 launch-page.html。卡面原图地址从该页实际图片元素提取，去掉 EQL CDN 的显示缩放参数，下载原始资源；没有拼造图片 ID、生成或放大原图。
- [Topps 官方完整清单 PDF](https://cdn.shopify.com/s/files/1/0662/9749/5709/files/26TCF1_CHECKLIST.xlsx_-_Read-Only.pdf?v=1791482940)，保存为 official-checklist.pdf（7 页，146,415 字节）。人物、实际卡号、所属车队与子系列逐张对照此清单；已提取文本并渲染核对签字清单。
- [Checklist Insider 2026 Chrome 指南](https://www.checklistinsider.com/2026-topps-chrome-formula-1-racing) 的公开原始图片补充 10 张，具体 xcdn 地址逐张保存在 cards.json。与官方重复的三签字卡仅保留官方版本。

## 清晰度与完整卡面

官方 9 张源图原生长边为 1050 或 1225 像素；补充图原生长边为 980–1050 像素，Alonso 赛车卡原生为 1225×875。全部未缩放源文件保存在 `.cache/topps-originals/{id}.ext`。应用内 WebP 保持比例、最大边 1200、不放大；质量90、method6、Pillow13.0.0，无卡面裁切。每张原生尺寸、输出尺寸、源与输出SHA-256、maxSize1200见 manifest.json。

没有加入盒图、卡背、卖家水印或多个独立卡面的拼图。Podium Triple Autographs 本身是一张真实三签字卡，保留其完整横版。蒙版高亮只提取真实可见笔迹；三签字卡包含三个人的签字。

## 卡号与版本

| ID | 真实卡号 | 人物 | 子系列 / 展示版本 | 来源 |
| --- | --- | --- | --- | --- |
| chrome-2026-cac-ka-superfractor | CAC-KA | Kimi Antonelli | Chrome Autographs · Superfractor | Topps 官方 |
| chrome-2026-r17-vrs-superfractor | R17-VRS | Max Verstappen / George Russell / Carlos Sainz | Podium Triple Autographs · Superfractor | Topps 官方 |
| chrome-2026-cac-ln-orange | CAC-LN | Lando Norris | Chrome Autographs · Orange Refractor | Topps 官方 |
| chrome-2026-hlx-7 | HLX-7 | Charles Leclerc | Helix | Topps 官方 |
| chrome-2026-cac-mv-black | CAC-MV | Max Verstappen | Chrome Autographs · Black Refractor | Topps 官方 |
| chrome-2026-tg-4-green | TG-4 | Kimi Antonelli | The Grid · Green Refractor | Topps 官方 |
| chrome-2026-f1-2 | F1-2 | Oscar Piastri | Chrome Anime | Topps 官方 |
| chrome-2026-fut-1-autograph | FUT-1 | Arvid Lindblad | Futuro Chrome Autographs | Topps 官方 |
| chrome-2026-ditr-6-red | DITR-6 | Isack Hadjar | Dancing in the Rain · Red Refractor | Topps 官方 |
| chrome-2026-101 | 101 | Fernando Alonso | Base · F1 Cars | 公开原始预览 |
| chrome-2026-143 | 143 | Isack Hadjar | Base · Grand Prix Driver of the Day | 公开原始预览 |
| chrome-2026-sw-15 | SW-15 | Oliver Bearman | Speed Wheels | 公开原始预览 |
| chrome-2026-atm-5 | ATM-5 | Max Verstappen | Austin to Mexico City | 公开原始预览 |
| chrome-2026-ditr-22 | DITR-22 | Valtteri Bottas | Dancing in the Rain | 公开原始预览 |
| chrome-2026-hlx-10 | HLX-10 | Carlos Sainz | Helix | 公开原始预览 |
| chrome-2026-tg-3-superfractor | TG-3 | George Russell | The Grid · Superfractor | 公开原始预览 |
| chrome-2026-cac-mv-molten-mercury | CAC-MV | Max Verstappen | Chrome Autographs · Molten Mercury Refractor | 公开原始预览 |
| chrome-2026-vue-pg-red | VUE-PG | Pierre Gasly | Vuelta 1 Autographs · Red Refractor | 公开原始预览 |
| chrome-2026-dpa-al | DPA-AL | Arvid Lindblad | F1 Debut Patch Autographs | 公开原始预览 |

特别核对：Kimi Antonelli 的意大利旗帜卡是 TG-4 The Grid Green Refractor，不是 Neon Nations；Pierre Gasly 的瓷砖设计签字卡是 VUE-PG Vuelta 1 Autographs Red Refractor，不是 CAC-PG；三签字是 R17-VRS（2025 阿塞拜疆站领奖台），由 Max Verstappen、George Russell、Carlos Sainz 共同出现。2026 系列回顾 2025 赛果，因此 Hadjar Driver of the Day 卡依照卡面与官方清单记 Racing Bulls，避免套用他在新赛季的车队。

## 游戏分组与权益

common/uncommon/rare/epic/skin/legendary 仅为游戏分组，不是实体卡的概率、价格或发行数量。页面中的限量序号与签名都是原卡面已有的内容；游戏不授予实体卡、签名或兑奖权益。相关卡面、人物与标志权利归 Topps、F1、车队和各自权利人所有。
