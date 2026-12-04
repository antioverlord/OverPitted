#!/usr/bin/env python3
"""Generate self-contained OverPitted branding from vector geometry and font outlines.

Requires Pillow 13, fonttools[woff] 4.69.1, Node.js and sharp 0.35.5.
Example: python scripts/generate-branding.py --sharp-module /path/to/node_modules/sharp/dist/index.mjs
The historical tyre reference is not required. SVG lettering is exported as paths, never linked fonts.
"""
from __future__ import annotations

import argparse
from io import BytesIO
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
LOCAL_MODULES = ROOT / '.cache/branding-python'
if LOCAL_MODULES.exists():
    sys.path.insert(0, str(LOCAL_MODULES))
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from PIL import Image, ImageDraw

OUTPUT = ROOT / 'public/branding'
FONT = ROOT / 'src/assets/fonts/Formula1-Black.woff2'
HISTORICAL_REFERENCE = {
    'name': 'F1_tire_Pirelli_PZero_Pink.svg.webp',
    'sha256': 'bcf8c5be1fc3d8c6a5f9a89432bd1d3512c0fdc772ef5b91e5e62296fa7ebea1',
    'bundled': False,
    'usage': 'Historical visual reference; not required for regeneration',
}
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
PALETTE = {'tyre': '#333333', 'sidewall': '#ffb3c3', 'rim': '#a8a8a8', 'spokes': '#7f7f7f'}


def number(value: float) -> str:
    return f'{value:.6f}'.rstrip('0').rstrip('.')


def arc(radius: float, start: float, end: float) -> str:
    def point(angle):
        radians = math.radians(angle)
        return number(480 + radius * math.cos(radians)) + ',' + number(480 + radius * math.sin(radians))
    return f'M{point(start)}A{number(radius)},{number(radius)} 0 0 1 {point(end)}'


def lettering(font: TTFont) -> str:
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    metrics = font['hmtx'].metrics

    def outline(character: str) -> tuple[str, int]:
        name = cmap[ord(character)]
        pen = SVGPathPen(glyphs)
        glyphs[name].draw(pen)
        return pen.getCommands(), metrics[name][0]

    paths = []
    # The baseline follows the upper sidewall. Each glyph stays tangent to the circle.
    text, scale, radius, tracking = 'OverPitted', .0585, 346, 2.8
    advances = [outline(character)[1] * scale for character in text]
    length = sum(advances) + tracking * (len(text)-1)
    cursor = -length / 2
    for character, advance in zip(text, advances):
        path, units = outline(character)
        angle = -90 + math.degrees((cursor + advance/2) / radius)
        radians = math.radians(angle)
        x, y = 480 + radius*math.cos(radians), 480 + radius*math.sin(radians)
        transform = f'translate({number(x)} {number(y)}) rotate({number(angle+90)}) scale({number(scale)} {-scale}) translate({number(-units/2)} 0)'
        paths.append(f'<path d="{path}" transform="{transform}"/>')
        cursor += advance + tracking
    # A restrained bottom monogram replaces the source's product marking.
    scale, tracking = .092, 5
    advances = [outline(character)[1] * scale for character in 'OP']
    cursor = 480 - (sum(advances) + tracking)/2
    for character, advance in zip('OP', advances):
        path, _ = outline(character)
        paths.append(f'<path d="{path}" transform="translate({number(cursor)} 870) scale({scale} {-scale})"/>')
        cursor += advance + tracking
    return '\n'.join(paths)


def svg_source() -> str:
    font = TTFont(FONT)
    spokes = '\n'.join(f'<rect x="464" y="258" width="32" height="222" fill="#fff" transform="rotate({i*36} 480 480)"/>' for i in range(10))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 960" width="960" height="960" role="img" aria-labelledby="title desc">
<title id="title">OverPitted</title>
<desc id="desc">Flat pink sidewall tyre with a grey ten-spoke wheel, OverPitted lettering above and OP below. Transparent outside the tyre and through the wheel openings.</desc>
<defs><mask id="wheel-openings" maskUnits="userSpaceOnUse" x="0" y="0" width="960" height="960">
<rect width="960" height="960" fill="#fff"/>
<circle cx="480" cy="480" r="191" fill="#000"/>
<circle cx="480" cy="480" r="81" fill="#fff"/>
{spokes}
<circle cx="480" cy="480" r="53" fill="#000"/>
</mask></defs>
<g mask="url(#wheel-openings)">
<circle cx="480" cy="480" r="480" fill="{PALETTE['tyre']}"/>
<g fill="none" stroke="{PALETTE['sidewall']}" stroke-width="36" stroke-linecap="butt">
<path d="{arc(400,145,235)}"/>
<path d="{arc(400,305,395)}"/>
</g>
<circle cx="480" cy="480" r="267" fill="{PALETTE['rim']}"/>
<circle cx="480" cy="480" r="222" fill="{PALETTE['spokes']}"/>
</g>
<g fill="{PALETTE['sidewall']}">{lettering(font)}</g>
</svg>'''


def render(node: str, sharp_module: str) -> None:
    script = '''import { pathToFileURL } from 'node:url';
const [modulePath, source, output] = process.argv.slice(1);
const {default: sharp} = await import(modulePath === 'sharp' ? 'sharp' : pathToFileURL(modulePath).href);
await sharp(source,{density:192}).resize(1024,1024).png({compressionLevel:9,adaptiveFiltering:false,palette:false}).toFile(output);
'''
    subprocess.run([node, '--input-type=module', '-e', script, sharp_module,
                    str(OUTPUT/'overpitted-tire.svg'), str(OUTPUT/'overpitted-tire.png')], check=True, cwd=ROOT)


def verify_ico(path: Path) -> None:
    data = path.read_bytes()
    reserved, image_type, count = struct.unpack_from('<HHH', data)
    assert (reserved, image_type, count) == (0, 1, len(ICO_SIZES))
    sizes = []
    for index in range(count):
        w, h, _, _, planes, depth, length, offset = struct.unpack_from('<BBBBHHII', data, 6+16*index)
        w, h = w or 256, h or 256
        assert w == h and depth == 32 and planes in (0, 1)
        with Image.open(BytesIO(data[offset:offset+length])) as frame:
            assert frame.size == (w,h) and frame.mode == 'RGBA'
            # At 16px the 1.8px central opening covers part of the center pixel.
            assert frame.getpixel((0,0))[3] == 0
            assert frame.getpixel((w//2,h//2))[3] < (128 if w == 16 else 12)
        sizes.append(w)
    assert sorted(sizes) == ICO_SIZES


def make_preview(master: Image.Image) -> Path:
    # Large enough to inspect edges while keeping native small icon samples visible.
    output = ROOT / '.cache/branding-preview.jpg'
    output.parent.mkdir(parents=True, exist_ok=True)
    sheet = Image.new('RGB', (1160,800), '#eceff2')
    draw = ImageDraw.Draw(sheet)
    draw.rectangle((580,0,1160,800), fill='#171b21')
    for side, label, foreground in [(0,'LIGHT','#333333'),(580,'DARK','#dce2e9')]:
        draw.text((side+24,22),label,fill=foreground)
        icon=master.resize((512,512),Image.Resampling.LANCZOS)
        sheet.paste(icon,(side+34,65),icon)
        draw.text((side+20,610),'Native icon sizes: 16 / 24 / 32 / 48 / 128; above: 512',fill=foreground)
        x=side+24
        for size in [16,24,32,48,128]:
            icon=master.resize((size,size),Image.Resampling.LANCZOS)
            sheet.paste(icon,(x,650+(128-size)//2),icon)
            x+=size+22
    sheet.save(output, quality=83, optimize=True)
    assert output.stat().st_size < 700000
    return output


def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node',default=shutil.which('node') or 'node')
    parser.add_argument('--sharp-module',default='sharp')
    args=parser.parse_args()
    OUTPUT.mkdir(parents=True,exist_ok=True)
    (OUTPUT/'overpitted-tire.svg').write_text(svg_source()+'\n',encoding='utf8')
    render(args.node,args.sharp_module)
    with Image.open(OUTPUT/'overpitted-tire.png') as image:
        master=image.convert('RGBA')
    master.resize((512,512),Image.Resampling.LANCZOS).save(OUTPUT/'overpitted-icon.png',format='PNG',optimize=True)
    master.save(OUTPUT/'overpitted-icon.ico',format='ICO',sizes=[(size,size) for size in ICO_SIZES],bitmap_format='png')
    verify_ico(OUTPUT/'overpitted-icon.ico')
    preview=make_preview(master)
    manifest={'historicalReference':HISTORICAL_REFERENCE,
              'font':str(FONT.relative_to(ROOT)).replace('\\','/'),'fontSha256':hashlib.sha256(FONT.read_bytes()).hexdigest(),
              'palette':PALETTE,'icoSizes':ICO_SIZES,'transparentOutsideAndWheelOpenings':True,
              'rasterizer':'sharp 0.35.5 / SVG path outlines','fontTools':'4.69.1','pillow':'13.0.0',
              'outputs':{p.name:{'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size} for p in sorted(OUTPUT.glob('overpitted-*'))}}
    (OUTPUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print('Created SVG, 1024 master PNG, 512 app PNG, ICO '+','.join(map(str,ICO_SIZES)))
    print('Preview:',preview,preview.stat().st_size,'bytes')


if __name__ == '__main__':
    main()
