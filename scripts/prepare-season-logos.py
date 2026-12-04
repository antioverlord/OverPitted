"""Remove connected tile backgrounds from 2018–2023 logos; preserve original assets.

Run after sync:season-visuals or extract-season-logos.py. Requires Pillow.
2024+ logos already have alpha and include intentional white artwork.
"""
from collections import Counter, deque
import json
from pathlib import Path
from PIL import Image


def transparent_logo(image, background):
    image = image.convert('RGBA')
    width, height = image.size
    pixels = image.load()
    visited = set()
    queue = deque([(x, y) for x in range(width) for y in (0, height - 1)]
                  + [(x, y) for y in range(height) for x in (0, width - 1)])
    while queue:
        x, y = queue.popleft()
        if (x, y) in visited or not (0 <= x < width and 0 <= y < height):
            continue
        visited.add((x, y))
        r, g, b, alpha = pixels[x, y]
        if alpha and max(abs(channel - target) for channel, target in zip((r, g, b), background)) > 24:
            continue
        pixels[x, y] = (r, g, b, 0)
        queue.extend(((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)))
    bounds = image.getbbox()
    if not bounds:
        raise ValueError('Background removal erased the entire logo')
    return image.crop(bounds)


if __name__ == '__main__':
    manifest_path = Path('src/data/season-visuals.json')
    catalog = json.loads(manifest_path.read_text(encoding='utf-8'))
    count = 0
    for year in range(2018, 2024):
        for team, asset in catalog[str(year)]['teams'].items():
            original = Path('public' + asset['path'])
            image = Image.open(original).convert('RGBA')
            # Aston Martin used a green tile; the other old tiles were white.
            background = (255, 255, 255)
            if team == 'aston martin':
                colors = Counter({color[:3]: count for count, color in image.getcolors(image.width * image.height) if color[3] == 255})
                background = colors.most_common(1)[0][0]
            result = transparent_logo(image, background)
            target = original.with_name(original.stem + '-transparent.png')
            result.save(target)
            asset['transparentPath'] = '/' + target.relative_to('public').as_posix()
            count += 1
    manifest_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'Prepared {count} transparent logos; originals retained.')
