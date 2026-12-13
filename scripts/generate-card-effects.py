#!/usr/bin/env python3
"""Derive signature-only highlight masks from verified local card fronts.

Requires Pillow 13.0.0. Run from any directory; --verify-only checks existing outputs.
Only manually reviewed cards receive signature masks. Other cards, including new
autographs, receive dimensions and an image version until their regions are reviewed.
"""
from __future__ import annotations

import argparse
from io import BytesIO
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'src/data/topps-cards.json'
IMAGE_MANIFEST = ROOT / 'scripts/topps-image-manifest.json'
EFFECTS = ROOT / 'src/data/card-effects.json'
MASK_MANIFEST = ROOT / 'scripts/card-effects-manifest.json'

# Hand-reviewed regions, in pixels of SIGNATURE_REFERENCE_SIZES: x, y, width, height.
# Restrict colour extraction to the autograph, excluding cars, clothing and printed captions.
SIGNATURE_ROIS = {
    'chrome-2024-1954-alo': [270, 135, 205, 90],
    'chrome-2024-cms-nor': [238, 618, 190, 168],
    'chrome-2024-cms-ham': [232, 700, 271, 227],
    'chrome-2025-cac-pia-superfractor': [200, 648, 390, 128],
    'chrome-2025-75a-4': [240, 630, 140, 166],
    'chrome-2025-75a-8': [80, 610, 470, 190],
    'chrome-2025-fut-had': [225, 605, 330, 91],
    'chrome-2025-cms-rai': [130, 570, 410, 186],
    'chrome-2025-cms-mon-superfractor': [120, 574, 465, 187],
    'chrome-2025-oc-ham-superfractor': [235, 560, 350, 215],
    'chrome-2025-oc-ham-red': [145, 540, 410, 240],
    'chrome-2026-cac-ka-superfractor': [275, 730, 270, 175],
    'chrome-2026-r17-vrs-superfractor': [440, 65, 420, 735],
    'chrome-2026-cac-ln-orange': [267, 627, 342, 313],
    'chrome-2026-cac-mv-black': [245, 750, 345, 130],
    'chrome-2026-fut-1-autograph': [290, 840, 260, 135],
    'chrome-2026-cac-mv-molten-mercury': [165, 630, 425, 145],
    'chrome-2026-vue-pg-red': [180, 415, 300, 180],
    'chrome-2026-dpa-al': [80, 750, 455, 190],
}

# Original dimensions used for the manual review, captured before image upgrades.
# Keep this reference immutable: reading the last generated metadata here would
# rescale from an already upgraded size on subsequent runs and move the mask.
# Scaling is only valid for a higher-resolution copy of the same complete card face;
# a different crop, orientation or autograph requires another manual region review.
SIGNATURE_REFERENCE_SIZES = {
    'chrome-2024-1954-alo': (586, 418),
    'chrome-2024-cms-nor': (750, 1050),
    'chrome-2024-cms-ham': (857, 1200),
    'chrome-2025-cac-pia-superfractor': (714, 1000),
    'chrome-2025-75a-4': (716, 1000),
    'chrome-2025-75a-8': (728, 1000),
    'chrome-2025-fut-had': (709, 1000),
    'chrome-2025-cms-rai': (739, 1000),
    'chrome-2025-cms-mon-superfractor': (733, 1000),
    'chrome-2025-oc-ham-superfractor': (752, 1000),
    'chrome-2025-oc-ham-red': (715, 1000),
    'chrome-2026-cac-ka-superfractor': (857, 1200),
    'chrome-2026-r17-vrs-superfractor': (1200, 857),
    'chrome-2026-cac-ln-orange': (857, 1200),
    'chrome-2026-cac-mv-black': (857, 1200),
    'chrome-2026-fut-1-autograph': (857, 1200),
    'chrome-2026-cac-mv-molten-mercury': (750, 1050),
    'chrome-2026-vue-pg-red': (1000, 710),
    'chrome-2026-dpa-al': (719, 1000),
}

# Hologram signature stickers also contain pale blue reflections. Dark-ink ceilings keep
# those panels transparent while retaining the actual pen strokes in each reviewed face.
INK_CEILINGS = {
    'chrome-2024-1954-alo': (110, 180),
    'chrome-2024-cms-nor': (110, 165),
    'chrome-2024-cms-ham': (110, 160),
    'chrome-2025-cac-pia-superfractor': (105, 135),
    'chrome-2026-r17-vrs-superfractor': (130, 185),
    'chrome-2026-cac-ln-orange': (120, 175),
    'chrome-2026-fut-1-autograph': (130, 190),
    'chrome-2026-vue-pg-red': (120, 175),
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def scaled_region(region: list[int], reference: tuple[int, int], size: tuple[int, int]) -> list[int]:
    """Map reviewed box edges into a replacement image of the same complete face."""
    rw, rh = reference
    width, height = size
    if min(rw, rh, width, height) <= 0 or (rw > rh) != (width > height):
        raise ValueError('Signature source orientation changed; manually review the replacement face')
    x, y, w, h = region
    if min(x, y) < 0 or min(w, h) <= 0 or x + w > rw or y + h > rh:
        raise ValueError('Signature region exceeds its reviewed reference size')
    left, top = round(x * width / rw), round(y * height / rh)
    right, bottom = round((x + w) * width / rw), round((y + h) * height / rh)
    if right <= left or bottom <= top:
        raise ValueError('Replacement face is too small for the reviewed signature region')
    return [left, top, right - left, bottom - top]


def signature_mask(image: Image.Image, roi: list[int], ceilings: tuple[int, int], dark_ink: list[int] | None = None) -> Image.Image:
    x, y, width, height = roi
    if x < 0 or y < 0 or x + width > image.width or y + height > image.height:
        raise ValueError('Signature region exceeds the source card')
    alpha = Image.new('L', image.size)
    pixels = alpha.load()
    source = image.convert('RGB').load()
    for py in range(y, y + height):
        for px in range(x, x + width):
            red, green, blue = source[px, py]
            # Blue/cyan ink must separate from the red channel; grey/printed black stays transparent.
            # A soft chroma ramp retains antialiased edges without filling the signature panel.
            chroma = min(blue - red - 13, (blue + green) / 2 - red - 9, blue - green * 0.87)
            red_max, green_max = ceilings
            if blue >= 55 and chroma > 0 and red < red_max and green < green_max:
                pixels[px, py] = min(255, round(chroma * 10), (red_max - red) * 18, (green_max - green) * 18)
            if dark_ink:
                dx, dy, dw, dh = dark_ink
                # The third autograph is printed over amber foil: its dark blue loses chroma
                # at the edges. In this separately reviewed pen-only box, dark blue/grey
                # ink contrasts with the bright warm foil even where it is not blue-dominant.
                if dx <= px < dx + dw and dy <= py < dy + dh and red < 110 and green < 120 and blue >= 45 and blue >= green * .75:
                    pixels[px, py] = max(pixels[px, py], min(255, (110 - red) * 12, (120 - green) * 12))
    # Ignore isolated colour/compression specks without joining or drawing any new strokes.
    unseen = {(px, py) for py in range(y, y + height) for px in range(x, x + width) if pixels[px, py] > 10}
    components = []
    while unseen:
        seed = unseen.pop()
        component = [seed]
        queue = [seed]
        while queue:
            px, py = queue.pop()
            for dx in [-1, 0, 1]:
                for dy in [-1, 0, 1]:
                    neighbour = (px + dx, py + dy)
                    if neighbour in unseen:
                        unseen.remove(neighbour)
                        component.append(neighbour)
                        queue.append(neighbour)
        components.append(component)
    minimum = max(4, round(max(map(len, components), default=0) * 0.008))
    kept = Image.new('L', image.size)
    selected = kept.load()
    for component in components:
        if len(component) >= minimum:
            for px, py in component:
                selected[px, py] = pixels[px, py]
    alpha = kept
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.32))
    # Clip again after blur so effects never escape the reviewed region.
    clipped = Image.new('L', image.size)
    clipped.paste(alpha.crop((x, y, x + width, y + height)), (x, y))
    result = Image.new('RGBA', image.size, (150, 228, 255, 0))
    result.putalpha(clipped)
    return result


def build(verify_only: bool) -> None:
    cards = json.loads(CATALOG.read_text(encoding='utf-8'))
    originals = json.loads(IMAGE_MANIFEST.read_text(encoding='utf-8'))
    ids = {card['id'] for card in cards}
    if set(originals) != ids:
        raise ValueError('Card catalog and source image manifest disagree')
    if set(SIGNATURE_ROIS) != set(SIGNATURE_REFERENCE_SIZES):
        raise ValueError('Every reviewed signature region must have its original reference size')
    metadata = {}
    masks = {}
    for card in cards:
        card_id = card['id']
        if card.get('imageStatus') == 'missing':
            if card.get('image') or card.get('imageUrl') or originals[card_id].get('imageStatus') != 'missing':
                raise ValueError(f'Invalid missing-image record: {card_id}')
            continue
        asset = ROOT / ('public' + card['image'])
        data = asset.read_bytes()
        if digest(data) != originals[card_id]['assetSha256']:
            raise ValueError(f'Card source checksum mismatch: {card_id}')
        with Image.open(BytesIO(data)) as source:
            source.load()
            if list(source.size) != originals[card_id]['assetSize']:
                raise ValueError(f'Card source dimensions mismatch: {card_id}')
            entry = {'width': source.width, 'height': source.height, 'imageVersion': digest(data)[:12]}
            if card_id in SIGNATURE_ROIS:
                reference = SIGNATURE_REFERENCE_SIZES[card_id]
                roi = scaled_region(SIGNATURE_ROIS[card_id], reference, source.size)
                ceilings = INK_CEILINGS.get(card_id, (220, 245))
                dark_ink = scaled_region([575, 565, 145, 225], reference, source.size) if card_id == 'chrome-2026-r17-vrs-superfractor' else None
                mask = signature_mask(source, roi, ceilings, dark_ink)
                bounds = mask.getchannel('A').getbbox()
                if not bounds:
                    raise ValueError(f'Empty signature mask: {card_id}')
                left, top, right, bottom = bounds
                entry['signatureMask'] = '/cards/effects/' + card_id + '-signature.png'
                entry['signatureBox'] = [left, top, right - left, bottom - top]
                encoded = BytesIO()
                mask.save(encoded, format='PNG', optimize=True)
                output = encoded.getvalue()
                entry['signatureVersion'] = digest(output)[:12]
                target = ROOT / ('public' + entry['signatureMask'])
                if verify_only:
                    if target.read_bytes() != output:
                        raise ValueError(f'Signature mask reproduction mismatch: {card_id}')
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(output)
                masks[card_id] = {'sourceSha256': digest(data), 'maskSha256': digest(output), 'roi': roi, 'redGreenCeilings': list(ceilings),
                                  'size': list(source.size), 'nontransparentPixels': sum(value > 0 for value in mask.getchannel('A').get_flattened_data())}
                if dark_ink:
                    masks[card_id]['darkInkRegion'] = dark_ink
            metadata[card_id] = entry
    rendered_metadata = json.dumps(metadata, ensure_ascii=False, indent=2) + '\n'
    rendered_manifest = json.dumps(masks, ensure_ascii=False, indent=2) + '\n'
    if verify_only:
        if EFFECTS.read_text(encoding='utf-8') != rendered_metadata or MASK_MANIFEST.read_text(encoding='utf-8') != rendered_manifest:
            raise ValueError('Card effects metadata does not reproduce exactly')
    else:
        EFFECTS.write_text(rendered_metadata, encoding='utf-8')
        MASK_MANIFEST.write_text(rendered_manifest, encoding='utf-8')
    print(f"{'Verified' if verify_only else 'Generated'} {len(metadata)} dimensions and {len(masks)} signature masks; original card bytes unchanged")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-only', action='store_true')
    build(parser.parse_args().verify_only)
