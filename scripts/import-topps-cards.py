#!/usr/bin/env python3
"""Import the reviewed Topps card fronts, or verify the shipped offline assets.

Requires Python 3.10+ and Pillow (python -m pip install Pillow).
Usage: python scripts/import-topps-cards.py [--refresh | --verify-only] [--originals DIRECTORY]
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
import json
from pathlib import Path
import urllib.request
from urllib.parse import quote

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "src/data/topps-cards.json"
MANIFEST = ROOT / "scripts/topps-image-manifest.json"
MAX_BYTES = 25 * 1024 * 1024
MAX_ASSET_BYTES = 1_000_000


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def target_path(card: dict) -> Path:
    image = card["image"]
    if not image.startswith("/cards/topps/") or not image.endswith(".webp"):
        raise ValueError(f"Unexpected image path: {image}")
    target = (ROOT / "public" / image.lstrip("/")).resolve()
    if target.parent != (ROOT / "public/cards/topps").resolve():
        raise ValueError(f"Image path escapes the asset directory: {image}")
    return target


def validate_asset(card: dict, entry: dict) -> None:
    target = target_path(card)
    data = target.read_bytes()
    if not 128 < len(data) < MAX_ASSET_BYTES:
        raise ValueError(f"Card image must be smaller than 1 MB: {target.name}")
    if sha256(data) != entry["assetSha256"]:
        raise ValueError(f"Asset checksum mismatch: {target.name}")
    with Image.open(BytesIO(data)) as image:
        image.load()
        if image.format != "WEBP" or list(image.size) != entry["assetSize"]:
            raise ValueError(f"Unexpected asset format or dimensions: {target.name}")


def import_card(card: dict, entry: dict, refresh: bool, verify_only: bool, originals: Path | None) -> str:
    if card.get('imageStatus') == 'missing':
        if card.get('image') or card.get('imageUrl') or entry.get('imageStatus') != 'missing':
            raise ValueError(f"Invalid missing-image record: {card['id']}")
        return f"Pending image {card['id']}"
    target = target_path(card)
    if target.exists() and not refresh:
        validate_asset(card, entry)
        return f"Verified {card['id']}"
    if verify_only:
        raise FileNotFoundError(target)
    local = list(originals.glob(card["id"] + ".*")) if originals else []
    if len(local) > 1:
        raise ValueError(f"Multiple original files for {card['id']}")
    if local:
        data = local[0].read_bytes()
    else:
        request = urllib.request.Request(quote(card["imageUrl"], safe=':/?&=+%#@'), headers={"User-Agent": "OverPitted-CardImporter/1.0"})
        with urllib.request.urlopen(request, timeout=40) as response:
            if not response.headers.get_content_type().startswith("image/"):
                raise ValueError(f"Source did not return an image: {card['id']}")
            data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES or sha256(data) != entry["sourceSha256"]:
        raise ValueError(f"Source changed or exceeded size limit: {card['id']}; review before updating the manifest")
    with Image.open(BytesIO(data)) as original:
        original.load()
        image = ImageOps.exif_transpose(original)
        if entry.get("crop"):
            image = image.crop(tuple(entry["crop"]))
        image = image.convert("RGB")
        max_size = entry.get("maxSize", 1000)
        if not isinstance(max_size, int) or not 100 <= max_size <= 2400:
            raise ValueError(f"Invalid reviewed image size: {card['id']}")
        image.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
        encoded = BytesIO()
        quality = entry.get("quality", 90)
        if not isinstance(quality, int) or not 1 <= quality <= 100:
            raise ValueError(f"Invalid reviewed image quality: {card['id']}")
        image.save(encoded, format="WEBP", quality=quality, method=6)
    result = encoded.getvalue()
    if len(result) >= MAX_ASSET_BYTES:
        raise ValueError(f"Encoded card image must be smaller than 1 MB: {card['id']}")
    if sha256(result) != entry["assetSha256"]:
        raise ValueError(f"Encoder output differs for {card['id']}; use Pillow {entry['pillowVersion']} for exact reproduction")
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(".webp.part")
    temporary.write_bytes(result)
    temporary.replace(target)
    validate_asset(card, entry)
    return f"Imported {card['id']}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Download and reproduce every reviewed source")
    mode.add_argument("--verify-only", action="store_true", help="Verify local files without network access")
    parser.add_argument("--originals", type=Path, help="Use saved source files named CARD_ID.extension before trying the network")
    args = parser.parse_args()
    cards = json.loads(CATALOG.read_text(encoding="utf-8"))
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if len({card["id"] for card in cards}) != len(cards) or set(manifest) != {card["id"] for card in cards}:
        raise ValueError("Catalog and image manifest IDs do not match uniquely")
    with ThreadPoolExecutor(max_workers=4) as executor:
        results = executor.map(lambda card: import_card(card, manifest[card["id"]], args.refresh, args.verify_only, args.originals), cards)
        for result in results:
            print(result)
    available = sum(card.get('imageStatus') != 'missing' for card in cards)
    print(f"Ready: {available} local card fronts, {len(cards) - available} catalog entries awaiting images")


if __name__ == "__main__":
    main()
