# OverPitted tyre branding

The user supplied `Pic/F1_tire_Pirelli_PZero_Pink.svg.webp` as the visual reference. It remains unchanged. This asset set recreates its flat dark tyre, pink sidewall arcs and grey ten-spoke wheel with vector geometry. The original Pirelli and P Zero lettering is replaced with OverPitted and an OP monogram.

Lettering uses outlined glyphs from the project's existing `src/assets/fonts/Formula1-Black.woff2`. The SVG contains paths and shapes only, with no external font or image dependencies. Transparent pixels outside the tyre and in the wheel openings are retained in the SVG, PNG and ICO exports.

Generated files:

- `overpitted-tire.svg`: scalable master, 960 × 960 viewBox.
- `overpitted-tire.png`: 1024 × 1024 RGBA master.
- `overpitted-icon.png`: 512 × 512 RGBA app/sidebar icon.
- `overpitted-icon.ico`: 16, 24, 32, 48, 64, 128 and 256 pixel RGBA PNG frames.
- `manifest.json`: reference/font hashes, palette and generated asset hashes.

Rebuild from the repository root using Python with Pillow 13.0.0 and `fonttools[woff]` 4.69.1, Node.js, and sharp 0.35.5:

```text
python scripts/generate-branding.py --sharp-module /absolute/path/to/node_modules/sharp/dist/index.mjs
```

For a normal local Node installation of sharp, `python scripts/generate-branding.py` also works. `--node` can select a Node executable. The script validates the seven 32-bit ICO payloads and creates a compressed light/dark size preview in `.cache/branding-preview.jpg`. Pinned tool versions produce identical output bytes. No generative image tool or remote artwork was used.
