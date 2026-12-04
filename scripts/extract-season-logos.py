"""Rebuild FIA PDF logo crops recorded in season-visuals.json (Pillow + pdftoppm)."""
import json
import subprocess
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from urllib.request import urlretrieve
from PIL import Image, ImageChops

cache = Path('.cache/season-visuals/pdf')
cache.mkdir(parents=True, exist_ok=True)
catalog = json.loads(Path('src/data/season-visuals.json').read_text(encoding='utf-8'))
for season in catalog.values():
    for asset in season['teams'].values():
        extraction = asset.get('extraction')
        if not extraction:
            continue
        source = urlparse(asset['source'])
        page = parse_qs(source.fragment)['page'][0]
        pdf = cache / Path(source.path).name
        if not pdf.exists():
            urlretrieve(asset['source'].split('#')[0], pdf)
        render = cache / f'{pdf.stem}-{page}'
        subprocess.run(['pdftoppm', '-f', page, '-l', page, '-scale-to', str(extraction['renderHeight']),
                        '-png', '-singlefile', str(pdf), str(render)], check=True)
        image = Image.open(render.with_suffix('.png')).convert('RGB').crop(extraction['crop'])
        bounds = ImageChops.difference(image, Image.new('RGB', image.size, 'white')).getbbox()
        target = Path('public' + asset['path'])
        target.parent.mkdir(parents=True, exist_ok=True)
        image.crop(bounds).save(target)
        print(target)
