"""Prepare offline WebP variants from the verified source manifest."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

from PIL import Image, __version__ as pillow_version

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
MAX_EDGE = 1200
QUALITY = 84
MIN_BYTES = 140_000
CACHE = ROOT / '.cache' / 'desktop-cards' / f'{pillow_version}-{MAX_EDGE}-{QUALITY}-{MIN_BYTES}'


def encode(data):
    with Image.open(BytesIO(data)) as image:
        if image.format != 'WEBP' or image.is_animated:
            return data
        image.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
        output = BytesIO()
        image.save(output, 'WEBP', quality=QUALITY, method=3)
        if output.tell() >= len(data):
            return data
        output.seek(0)
        with Image.open(output) as check:
            check.load()
            if check.size != image.size:
                raise ValueError('Unexpected dimensions after WebP encoding')
        return output.getvalue()


def write_atomic(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
    Path(temp.name).replace(path)


def prepare(entry):
    source_hash = entry['sha256']
    target = CACHE / (source_hash + '.webp')
    checksum = target.with_suffix('.sha256')
    if target.is_file() and checksum.is_file():
        data = target.read_bytes()
        digest = sha256(data).hexdigest()
        if digest.encode('ascii') == checksum.read_bytes():
            return digest
    data = (PUBLIC / 'cards' / entry['path']).read_bytes()
    if sha256(data).hexdigest() != source_hash:
        raise ValueError('Card changed during build: ' + entry['path'])
    result = encode(data)
    digest = sha256(result).hexdigest()
    write_atomic(target, result)
    write_atomic(checksum, digest.encode('ascii'))
    return digest


if __name__ == '__main__':
    manifest = json.loads((PUBLIC / 'card-assets-manifest.json').read_text('utf-8'))
    entries = [entry for entry in manifest['files'] if entry['path'].startswith('topps/')
               and entry['path'].endswith('.webp') and entry['bytes'] >= MIN_BYTES]
    CACHE.mkdir(parents=True, exist_ok=True)
    variants = {}
    with ThreadPoolExecutor(max_workers=min(16, os.cpu_count() or 1)) as pool:
        for entry, digest in zip(entries, pool.map(prepare, entries)):
            variants[entry['sha256']] = digest
            if len(variants) % 1000 == 0:
                print(f'[desktop-cards] {len(variants)}/{len(entries)}', file=sys.stderr)
    print(json.dumps({'cache': str(CACHE), 'variants': variants}))
