# 2024 Topps Finest Formula 1 · 扩充记录

本页保留该批次导入时的历史来源与处理记录；当前图片、品质和完整目录见[总来源记录](SOURCES.md)。文中批次 JSON、原图及预览属于可清理的开发缓存，不作为发布附件；正式元数据与哈希保存在 `src/data/topps-cards.json` 和 `scripts/topps-image-manifest.json`。

核对日期：2026-12-04。来源为 [Grid Garage 的 2024 Finest 清单](https://www.gridgarage.co/checklists/2024-topps-finest-formula-1)及其每张卡的详情页。图片为公开提供的实体卡正面照片，原始资源地址来自清单的实际图片元素；每张卡的 `sourceUrl` 指向对应详情页，`imageUrl` 保留照片原地址。

卡号、人物、系列和所属车队对照对应页面。历史人物卡在来源中归于 Legends，统一显示为 F1 Legends，不推断未标明的拍摄年份及所属车队。未改变卡面文字或照片，仅按比例缩小并转 WebP；部分照片可见原始反光与保护套边缘。

审查时从 66 个候选中排除 4 张：#76 的照片实际上为 Intimidators 插卡；#78、#110 带序号但未确认平行版本；#115 的黑色纹理版本未确认。不把这些图片误标为基础卡。接纳 62 张，每 12 张生成一份不足 700 KiB 的 JPEG 预览后检查。

完整输入与输出 SHA-256、尺寸和编码器版本由批次 `manifest.json` 保留。原始图片位于开发缓存 `.cache/topps-originals/finest-2024-*.jpg`，打包后的 WebP 可以离线展示。
