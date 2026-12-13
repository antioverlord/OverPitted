#!/usr/bin/env python3
"""Download public checklist fronts into a resumable staging cache, below 1 MB each.

Run sync-gridgarage-checklists.mjs first. This command never edits the live catalog.
Images retain their original framing; no upscaling or generated replacement artwork.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
from pathlib import Path
import time
import urllib.request
from urllib.parse import quote

from PIL import Image, ImageOps, __version__ as PILLOW_VERSION

ROOT = Path(__file__).resolve().parents[1]
MAX_SOURCE_BYTES = 30_000_000
MAX_ASSET_BYTES = 1_000_000
MAX_SIZE = 1600


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def stage(card: dict, directory: Path) -> dict:
    key = digest(card['sourceUrl'].encode())[:20]
    asset = directory / 'assets' / f'gg-{key}.webp'
    record = directory / 'image-records' / f'{key}.json'
    if record.exists() and asset.exists():
        entry = json.loads(record.read_text(encoding='utf-8'))
        if entry['imageUrl'] == card['imageUrl'] and entry['assetSha256'] == digest(asset.read_bytes()):
            return entry
    error = None
    for attempt in range(3):
        try:
            request = urllib.request.Request(quote(card['imageUrl'], safe=':/?&=+%#@'), headers={'User-Agent': 'OverPitted-CardImporter/1.0'})
            with urllib.request.urlopen(request, timeout=30) as response:
                if not response.headers.get_content_type().startswith('image/'):
                    raise ValueError('Source is not an image')
                raw = response.read(MAX_SOURCE_BYTES + 1)
            if len(raw) > MAX_SOURCE_BYTES:
                raise ValueError('Source exceeds the 30 MB download limit')
            if raw.lstrip().lower().startswith((b'<!doctype html', b'<html')):
                raise ValueError('Source publishes an HTML page in place of a card image')
            with Image.open(BytesIO(raw)) as original:
                original.load()
                face = ImageOps.exif_transpose(original).convert('RGB')
                native_size = list(face.size)
                face.thumbnail((MAX_SIZE, MAX_SIZE), Image.Resampling.LANCZOS)
                for quality in (90, 86, 82, 78):
                    output = BytesIO()
                    face.save(output, format='WEBP', quality=quality, method=6)
                    encoded = output.getvalue()
                    if len(encoded) < MAX_ASSET_BYTES:
                        break
                else:
                    raise ValueError('Image cannot fit below 1 MB at the supported quality')
                width, height = face.size
            with Image.open(BytesIO(encoded)) as verified:
                verified.load()
                if verified.size != (width, height) or verified.format != 'WEBP':
                    raise ValueError('Encoded image failed verification')
            entry = {
                'sourceUrl': card['sourceUrl'], 'imageUrl': card['imageUrl'],
                'sourceSha256': digest(raw), 'assetSha256': digest(encoded),
                'nativeSize': native_size, 'assetSize': [width, height],
                'sourceBytes': len(raw), 'assetBytes': len(encoded),
                'maxSize': MAX_SIZE, 'quality': quality, 'pillowVersion': PILLOW_VERSION,
                'localAssetPath': str(asset.relative_to(ROOT)).replace('\\', '/'),
            }
            temporary = asset.with_suffix('.webp.part')
            temporary.write_bytes(encoded)
            temporary.replace(asset)
            record.write_text(json.dumps(entry, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            return entry
        except Exception as caught:
            error = caught
            if attempt < 2:
                time.sleep(.5 * (attempt + 1))
    return {'sourceUrl': card['sourceUrl'], 'imageUrl': card['imageUrl'], 'error': str(error)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=ROOT / '.cache/gridgarage-import')
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()
    directory = args.cache.resolve()
    if not directory.is_relative_to(ROOT):
        parser.error('Staging cache must be inside the workspace')
    for subdir in ('assets', 'image-records'):
        (directory / subdir).mkdir(parents=True, exist_ok=True)
    source = json.loads((directory / 'checklists.json').read_text(encoding='utf-8'))
    cards = [card for item in source['sets'] for card in item['cards'] if card.get('imageUrl')]
    if args.limit:
        cards = cards[:args.limit]
    entries, failures = [], []
    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=max(1, min(args.workers, 16))) as executor:
        futures = [executor.submit(stage, card, directory) for card in cards]
        for index, future in enumerate(as_completed(futures), 1):
            entry = future.result()
            (failures if 'error' in entry else entries).append(entry)
            if index % 100 == 0 or index == len(cards):
                progress = {'completed': index, 'total': len(cards), 'failed': len(failures), 'seconds': round(time.monotonic() - started)}
                (directory / 'image-progress.json').write_text(json.dumps(progress), encoding='utf-8')
                print(json.dumps(progress), flush=True)
    report = {'generatedAt': datetime.now(timezone.utc).isoformat(), 'sourceUrl': source['sourceUrl'],
              'expectedImages': len(cards), 'images': sorted(entries, key=lambda e: e['sourceUrl']),
              'failures': failures, 'totalBytes': sum(e['assetBytes'] for e in entries),
              'maxBytes': max((e['assetBytes'] for e in entries), default=0)}
    (directory / 'images.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key != 'images'}, ensure_ascii=False), flush=True)
    if failures:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
