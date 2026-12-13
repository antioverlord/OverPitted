# 卡面效果蒙版

本目录包含 19 张签字卡的透明高亮蒙版，依据现有真实卡面中可见的签字笔迹提取。原始卡片图片保持不变；没有描写或生成签名、补笔、改变照片或复制实体卡的其他设计。

来源沿用 [`/cards/topps/SOURCES.md`](../topps/SOURCES.md)、`src/data/topps-cards.json` 的逐卡 `sourceUrl` / `imageUrl` 与 `scripts/topps-image-manifest.json` 的校验值。本效果涉及 2024 Chrome 的 Fernando Alonso 1954 Signatures、Lando Norris / Lewis Hamilton Circuit Masters，以及 2025 Chrome 的 Oscar Piastri Chrome Autograph、George Russell / Pierre Gasly 1975 Speed Wheel Signatures、Isack Hadjar Futuro、Kimi Räikkönen / Juan Pablo Montoya Circuit Masters、Lewis Hamilton 两版 On-Card Autograph。

2026 Chrome 新增 8 张签字卡：Kimi Antonelli、Lando Norris、Max Verstappen 两版 Chrome Autographs，Arvid Lindblad Futuro 与 Debut Patch，Pierre Gasly Vuelta 1，以及包含 Verstappen / Russell / Sainz 三人笔迹的 Podium Triple Autographs。2026 原始卡面与清单来自 Topps 官方发布页、官方 CDN 清单及系列公开预览，逐卡来源记录于总目录。

`src/data/card-effects.json` 为全部 10,468 张在用卡片记录原图宽高和内容校验版本 `imageVersion`。加载地址带该版本，高清替换后不会继续使用旧缓存。已有手工审核签名区域的 19 张卡额外包含：

- `signatureMask`：本目录 PNG 的本地路径，图像尺寸与原卡一致。
- `signatureVersion`：蒙版内容校验版本，确保更换分辨率后加载对应的新蒙版。
- `signatureBox`：实际笔迹蒙版外接框，格式为 `[x, y, width, height]`，单位是原卡图像像素。

透明 PNG 的 RGB 为浅蓝色 `(150, 228, 255)`，alpha 仅覆盖手动核对的签名区域内的墨迹。通过颜色与亮度分离排除衣服、赛车、印刷标语与签字贴纸的浅蓝反光；移除孤立的压缩噪点后，使用半径 0.32 像素的轻微柔化。Hamilton Red 卡面的真实 “Forza Ferrari” 手写字样保留在蒙版中。三签字卡最下方 Carlos Sainz 的笔迹位于暗金色贴纸上，单独核对的小范围以暗蓝/灰色亮度差提取，完整保留实际笔迹；该范围记录于 `darkInkRegion`。

2024 Chrome 的 Norris / Hamilton Circuit Masters 卡升级为原生更高清版本后，两张区域按新原图逐张核对并重新提取。2026-12-08 扩充卡池与旧图升级时，保留这 19 张卡的签名设计，按最终图片尺寸调整区域并重新生成蒙版；完整变更见[图鉴导入记录](../../../docs/gridgarage-import.md)。

使用 Pillow 13.0.0 运行 `python scripts/generate-card-effects.py` 可重现全部文件；`--verify-only` 检查既有结果而不写入。脚本先逐张校验源卡 SHA-256、尺寸及完整卡池列表；手动区域、颜色参数、源卡和输出校验值记录在 `scripts/card-effects-manifest.json`。卡池或签字卡集合变化时须重新核对。

视觉检查只使用小于 700 KB 的分批 JPEG 预览。蒙版用于屏幕上的独立高亮层，不写回真实卡面；闪卡的光泽同样由界面图层显示。卡面、签名及标志的相关权利归 Topps、F1、车队、车手与各自权利人所有。
