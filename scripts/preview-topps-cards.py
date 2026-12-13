#!/usr/bin/env python3
"""Verify every bundled Topps face and save small contact sheets for visual review.

Usage: py scripts/preview-topps-cards.py [--verify-only] [--baseline FILE]
       [--upgrades FILE] [--regrade FILE]
The script never displays originals. Each JPEG holds at most 12 cards and stays below 700 KiB.
Baseline image changes require a version-1 upgrades list with cardId and exact old/new
sourceUrl, imageUrl, image and assetSha256 values. Rarity changes separately require a
version-1 changes list with cardId, oldRarity, newRarity and a nonempty reason.
"""
from __future__ import annotations

import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import textwrap
from urllib.parse import urlparse

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
IMAGE_ROOT = (ROOT / 'public/cards/topps').resolve()
RARITIES = {'common', 'uncommon', 'rare', 'epic', 'skin', 'legendary'}
PREVIEW_BUDGET = 700 * 1024
IDENTITY_FIELDS = ('id', 'name', 'driver', 'team', 'series', 'number', 'orientation')
IMAGE_FIELDS = ('sourceUrl', 'imageUrl', 'image')


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def change_records(path: Path | None, key: str, findings: list[str]) -> dict[str, dict]:
    """Load explicit exceptions without silently accepting duplicate/unknown records."""
    if path is None:
        return {}
    try:
        payload = json.loads(path.read_text(encoding='utf-8-sig'))
        if not isinstance(payload, dict) or type(payload.get('version')) is not int or payload['version'] != 1 or not isinstance(payload.get(key), list):
            raise ValueError(f'expected {{version: 1, {key}: [...]}}')
        records = {}
        for record in payload[key]:
            if not isinstance(record, dict) or not isinstance(record.get('cardId'), str) or not record['cardId']:
                raise ValueError('every record must contain a nonempty cardId')
            cid = record['cardId']
            if cid in records:
                raise ValueError(f'duplicate cardId: {cid}')
            records[cid] = record
        return records
    except (OSError, ValueError) as error:
        findings.append(f'{path}: invalid change manifest: {error}')
        return {}


def verify_baseline(baseline: dict, cards: list[dict], inspected: list[dict], upgrades: dict[str, dict],
                    regrades: dict[str, dict], findings: list[str]) -> dict[str, int]:
    current = {card['id']: card for card in cards}
    previous_cards = {card['id']: card for card in baseline['cards']}
    image_hashes = {card['id']: card['sha256'] for card in inspected}
    counts = {'preservedOriginals': 0, 'upgradedOriginals': 0, 'regradedOriginals': 0, 'compatibleOriginals': 0}
    for kind, records in [('upgrade', upgrades), ('regrade', regrades)]:
        for cid in records:
            if cid not in previous_cards or cid not in current:
                findings.append(f'{cid}: {kind} record must refer to an existing baseline and current card')
    for cid, previous in previous_cards.items():
        before = len(findings)
        item = current.get(cid)
        if item is None:
            findings.append(f'{cid}: original card was removed')
            continue
        for field in IDENTITY_FIELDS:
            default = 'portrait' if field == 'orientation' else None
            if previous.get(field, default) != item.get(field, default):
                findings.append(f'{cid}: original {field} changed')
        old_image = {field: previous.get(field) for field in IMAGE_FIELDS}
        old_image['assetSha256'] = baseline['sha256'][cid]
        new_image = {field: item.get(field) for field in IMAGE_FIELDS}
        new_image['assetSha256'] = image_hashes.get(cid)
        image_changed = old_image != new_image
        upgrade = upgrades.get(cid)
        if image_changed:
            if upgrade is None or upgrade.get('old') != old_image or upgrade.get('new') != new_image:
                findings.append(f'{cid}: image/source changes require exact old/new upgrade metadata and hashes')
        elif upgrade is not None:
            findings.append(f'{cid}: unused image upgrade record; image and source are unchanged')
        rarity_changed = previous.get('rarity') != item.get('rarity')
        regrade = regrades.get(cid)
        if rarity_changed:
            if (regrade is None or regrade.get('oldRarity') != previous.get('rarity')
                    or regrade.get('newRarity') != item.get('rarity')
                    or regrade.get('oldRarity') not in RARITIES or regrade.get('newRarity') not in RARITIES
                    or not isinstance(regrade.get('reason'), str) or not regrade['reason'].strip()):
                findings.append(f'{cid}: rarity changes require an exact old/new regrade record with a reason')
        elif regrade is not None:
            findings.append(f'{cid}: unused regrade record; rarity is unchanged')
        if len(findings) == before:
            counts['compatibleOriginals'] += 1
            counts['upgradedOriginals'] += int(image_changed)
            counts['regradedOriginals'] += int(rarity_changed)
            counts['preservedOriginals'] += int(not image_changed and not rarity_changed)
    return counts


def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in [Path('C:/Windows/Fonts/msyh.ttc'), Path('C:/Windows/Fonts/arial.ttf')]:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size)
    return ImageFont.load_default()


def bounded_jpeg(image: Image.Image) -> bytes:
    for quality in [88, 80, 72, 64, 54, 44]:
        output = BytesIO()
        image.save(output, format='JPEG', quality=quality, optimize=True)
        if output.tell() < PREVIEW_BUDGET:
            return output.getvalue()
    return bounded_jpeg(image.resize((int(image.width * .8), int(image.height * .8)), Image.Resampling.LANCZOS))


def sheets(cards: list[dict], output: Path) -> list[dict]:
    cards = [card for card in cards if card.get('imageStatus') != 'missing']
    results = []
    title_font, small_font = font(15), font(12)
    for offset in range(0, len(cards), 12):
        batch = cards[offset:offset + 12]
        width, cell_width, cell_height = 1120, 280, 405
        canvas = Image.new('RGB', (width, ((len(batch) + 3) // 4) * cell_height + 36), '#e6e8eb')
        draw = ImageDraw.Draw(canvas)
        draw.text((12, 7), f'Topps card faces {offset + 1}–{offset + len(batch)} / {len(cards)}', fill='#17212d', font=title_font)
        for index, card in enumerate(batch):
            x, y = index % 4 * cell_width, index // 4 * cell_height + 36
            draw.rounded_rectangle((x + 6, y + 3, x + cell_width - 6, y + cell_height - 6), radius=8, fill='white')
            with Image.open(ROOT / 'public' / card['image'].lstrip('/')) as original:
                face = ImageOps.exif_transpose(original).convert('RGB')
                face.thumbnail((250, 302), Image.Resampling.LANCZOS)
                canvas.paste(face, (x + (cell_width - face.width) // 2, y + 8 + (302 - face.height) // 2))
            draw.text((x + 14, y + 316), f"{offset + index + 1:03d}  #{card['number']}  {card['rarity']}", fill='#17212d', font=small_font)
            for row, label in enumerate(textwrap.wrap(card['id'], width=34)[:2]):
                draw.text((x + 14, y + 334 + row * 16), label, fill='#17212d', font=small_font)
            draw.text((x + 14, y + 372), card['driver'][:34], fill='#4b5563', font=small_font)
        path = output / f'cards-{offset // 12 + 1:03d}.jpg'
        data = bounded_jpeg(canvas)
        path.write_bytes(data)
        results.append({'file': str(path), 'cards': [c['id'] for c in batch], 'bytes': len(data)})
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--baseline', type=Path, help='Optional JSON containing old cards and their sha256 map')
    parser.add_argument('--upgrades', type=Path, help='Version-1 explicit image/source upgrades; requires --baseline')
    parser.add_argument('--regrade', type=Path, help='Version-1 explicit rarity changes and reasons; requires --baseline')
    parser.add_argument('--output', type=Path, default=ROOT / '.cache/card-previews')
    args = parser.parse_args()
    if (args.upgrades or args.regrade) and not args.baseline:
        parser.error('--upgrades and --regrade require --baseline')
    args.output.mkdir(parents=True, exist_ok=True)
    cards = json.loads((ROOT / 'src/data/topps-cards.json').read_text(encoding='utf-8-sig'))
    manifest_path = ROOT / 'scripts/topps-image-manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig')) if manifest_path.exists() else None
    ids, paths, hashes, groups, findings = set(), set(), {}, set(), []
    inspected, missing = [], []
    for card in cards:
        cid = card.get('id', '?')
        try:
            assert re.fullmatch(r'[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*', cid), 'unsafe ID'
            assert cid not in ids, 'duplicate ID'
            ids.add(cid)
            for field in ['name', 'driver', 'series', 'number']:
                assert isinstance(card.get(field), str) and card[field].strip(), f'missing {field}'
            assert isinstance(card.get('team'), str), 'team must be a string (empty when source does not identify a team)'
            assert card.get('rarity') in RARITIES, 'unknown rarity'
            groups.add(card['rarity'])
            fields = ['sourceUrl'] if card.get('imageStatus') == 'missing' else ['sourceUrl', 'imageUrl']
            for field in fields:
                url = urlparse(card[field])
                assert url.scheme == 'https' and '.' in (url.hostname or '') and not url.username and not url.password, f'invalid {field}'
            if card.get('imageStatus') == 'missing':
                assert card.get('image') == '' and card.get('imageUrl') == '', 'missing image must have empty asset/URL'
                if manifest is not None:
                    assert manifest[cid].get('imageStatus') == 'missing', 'missing image status absent from manifest'
                missing.append(cid)
                continue
            assert re.fullmatch(r'/cards/topps/[a-zA-Z0-9-]+\.(webp|png|jpg|jpeg)', card['image']), 'unsafe image path'
            path = (ROOT / 'public' / card['image'].lstrip('/')).resolve()
            assert path.parent == IMAGE_ROOT and path not in paths, 'reused or escaping asset path'
            paths.add(path)
            data = path.read_bytes()
            assert 128 < len(data) < 1_000_000, 'asset must be nonempty and smaller than 1 MB'
            digest = sha(data)
            assert digest not in hashes, f"asset duplicates {hashes.get(digest)}"
            hashes[digest] = cid
            with Image.open(BytesIO(data)) as image:
                image.load()  # Decode the complete pixel stream, not only the image header.
                w, h = ImageOps.exif_transpose(image).size
                assert w >= 100 and h >= 100, 'face too small for display'
                orientation = card.get('orientation', 'portrait')
                assert orientation in ['portrait', 'landscape'], 'unknown orientation'
                assert (w > h) == (orientation == 'landscape'), f'orientation {orientation} disagrees with {w}x{h}'
            if manifest is not None:
                entry = manifest[cid]
                assert entry['assetSha256'] == digest, 'manifest asset checksum mismatch'
                assert entry['assetSize'] == [w, h], 'manifest dimensions mismatch'
            inspected.append({'id': cid, 'width': w, 'height': h, 'orientation': orientation, 'bytes': len(data), 'sha256': digest})
        except (AssertionError, KeyError, OSError, ValueError) as error:
            findings.append(f'{cid}: {error}')
    if groups != RARITIES:
        findings.append(f'Missing rarity groups: {sorted(RARITIES - groups)}')
    if manifest is not None and set(manifest) != ids:
        findings.append('Manifest IDs differ from catalog IDs')
    baseline_counts = {'preservedOriginals': 0, 'upgradedOriginals': 0, 'regradedOriginals': 0, 'compatibleOriginals': 0}
    if args.baseline:
        baseline = json.loads(args.baseline.read_text(encoding='utf-8-sig'))
        upgrades = change_records(args.upgrades, 'upgrades', findings)
        regrades = change_records(args.regrade, 'changes', findings)
        baseline_counts = verify_baseline(baseline, cards, inspected, upgrades, regrades, findings)
    previews = sheets(cards, args.output) if not args.verify_only and not findings else []
    report = {'passed': not findings, 'cardCount': len(cards), 'decoded': len(inspected), 'missingImages': len(missing), **baseline_counts,
              'rarities': sorted(groups), 'landscape': sum(c['orientation'] == 'landscape' for c in inspected),
              'maxAssetBytes': max((c['bytes'] for c in inspected), default=0), 'findings': findings, 'assets': inspected, 'sheets': previews}
    report_path = args.output / 'verification.json'
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k not in ['assets', 'sheets']}, ensure_ascii=False))
    print(f'Report: {report_path}; contact sheets: {len(previews)}')
    raise SystemExit(0 if report['passed'] else 1)


if __name__ == '__main__':
    main()
