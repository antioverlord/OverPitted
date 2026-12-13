# 2024 Topps NOW F1 expansion

本页保留该批次导入时的历史来源与处理记录；当前图片、品质和完整目录见[总来源记录](SOURCES.md)。文中批次 JSON、原图及预览属于可清理的开发缓存，不作为发布附件；正式元数据与哈希保存在 `src/data/topps-cards.json` 和 `scripts/topps-image-manifest.json`。

Reviewed on 2026-12-04 (Asia/Shanghai). Contains **31 new, distinct flat base card fronts**: 9 portrait and 22 landscape cards, excluding existing #011 Zhou and #012 Norris.

Official Topps US / UK / Brazil product pages are recorded per card in `cards.json`; original public Shopify CDN links came from those indexed product images. All original bytes are saved as `.cache/topps-originals/CARD_ID.png`. Candidate images included numbered parallels, backs, wrong series and angled sleeved bundle previews; these were visually rejected. The selected fronts have no parallel serial number, sleeve or altered card design. Team cards and the British trio retain their actual subjects.

`manifest.json` uses the same schema as `scripts/topps-image-manifest.json`: source / asset SHA-256, crop, output size and Pillow version. Processing used Pillow 13.0.0, EXIF transpose, the bounding rectangle of pixels with alpha >= 250, RGB, max 1000 x 1000, WebP quality 90 / method 6. This removes transparent padding and original drop shadows; no face artwork, photograph, printed name, signature or card number was redrawn. Importer can reproduce these using the saved originals.

`review.json` maps every imported card to its inspected candidate and byte counts. The final cropped faces were inspected in three batches of 12 or fewer: `final-1.jpg` (338294 bytes), `final-2.jpg` (347853 bytes), `final-3.jpg` (174687 bytes). Every model-visible image stayed below 700 KB; original assets were never passed to the model.

The four game `rare` cards are #004 Bearman, #038 Hamilton, #055 Colapinto and #072 Verstappen; the remaining 27 are `common`. These labels are gameplay assignments only and make no claim about actual print runs, value, or Topps pack odds.

`finalize.py` and `download.py` document how this batch was selected and processed. They do not modify the app's main catalog, global manifest, saved collections or wallets. The parent task merges `cards.json` and `manifest.json` after review.
