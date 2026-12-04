# OverPitted 1.6.0 · 赛季筛选与卡面光效

图鉴按 2024、2025、2026 赛季筛选，移除细分产品系列选项。现有 147 张卡片来自 2024、2025 系列，2026 选择项显示尚未收录。卡号与赛季放在卡片下方，详情仍提供准确的原始系列名称及来源。

闪卡使用低强度彩虹扫光和闪点，保留照片及文字可读性。签名卡的局部高光由原始卡面中对应签名区域的蓝色笔迹提取，11 张签字卡分别定位，包含横版 Alonso 和珍藏 Norris 签字卡；不是给整个签名框加白色遮罩，也没有重绘或增加签名。

原始卡图、卡号、抽卡概率与保存的收藏数据不做修改。尺寸与签名区域保存在 `src/data/card-effects.json`，透明笔迹蒙版位于 `public/cards/effects/`，生成和验证工具为 `scripts/generate-card-effects.py`。

光效在图鉴、卡片详情、抽取结果及结果中的重点查看出现。揭晓完成前不渲染光效，避免通过卡背预先得知稀有度。未收集卡仍有较弱光效；系统启用减少动态效果后停止扫光和闪点动画，离屏或窗口不可见时暂停播放。

验证采用隔离档案与安全日志启动器：

```powershell
node scripts/smoke-desktop.mjs scripts/smoke-gacha.cjs
node scripts/smoke-desktop.mjs scripts/smoke-gacha.cjs --normal-motion
node scripts/smoke-desktop.mjs scripts/smoke-interface.cjs --collection-only
```

所有用于检查的截图均先压缩到 1 MiB 以下。

2026-12-04 验证：147 张卡图完整解码且原图校验值保持一致；11 张签名蒙版均在核对区域内。类型检查和生产构建通过，抽卡规则测试 19/19、减弱动画实机检查 10/10、正常动画检查 3/3、赛季图鉴检查 22/22 通过。覆盖横竖签名对齐、翻开前隐藏效果、动画暂停、2026 空状态和深浅主题布局。
