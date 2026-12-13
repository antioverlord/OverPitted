"""Incremental local image integrity/quality audit; never changes imported cards/assets."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from collections import defaultdict
from PIL import Image, ImageOps, ImageStat, ImageDraw, ImageFont
import hashlib, json, math

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.cache/gridgarage-import'
source = json.loads((CACHE / 'checklists.json').read_text(encoding='utf-8'))
cards = {card['sourceUrl']: card for group in source['sets'] for card in group['cards']}
records = []
for path in (CACHE / 'image-records').glob('*.json'):
    try: records.append(json.loads(path.read_text(encoding='utf-8')))
    except (json.JSONDecodeError, OSError): pass  # The importer may be writing this entry.
metrics_path = CACHE / 'image-quality-metrics.json'
metrics = json.loads(metrics_path.read_text(encoding='utf-8')) if metrics_path.exists() else {}

def inspect(record):
    digest = record['assetSha256']
    if digest in metrics: return digest, metrics[digest]
    try:
        asset = ROOT / record['localAssetPath']
        raw = asset.read_bytes()
        with Image.open(asset) as image:
            image.load()
            gray = image.convert('L')
            gray.thumbnail((64,64))
            histogram = gray.histogram()
            pixels = sum(histogram)
            entropy = -sum((n/pixels)*math.log2(n/pixels) for n in histogram if n)
            deviation = ImageStat.Stat(gray).stddev[0]
            reduced = image.convert('RGB').resize((32,32), Image.Resampling.LANCZOS)
            return digest, {'size': list(image.size), 'bytes': len(raw), 'shaVerified': hashlib.sha256(raw).hexdigest() == digest,
                'entropy': round(entropy, 3), 'standardDeviation': round(deviation, 3),
                'reducedPixelSha256': hashlib.sha256(reduced.tobytes()).hexdigest()}
    except Exception as error: return digest, {'error': str(error)}

with ThreadPoolExecutor(max_workers=4) as executor:
    for digest, result in executor.map(inspect, records): metrics[digest] = result
metrics_path.write_text(json.dumps(metrics, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')

def brief(record):
    card = cards.get(record['sourceUrl'], {})
    return {key:card.get(key) for key in ('slug','name','driver','number','subset','parallel','printRun','setSlug','sourceUrl')} | {
        'imageUrl':record['imageUrl'],'localAssetPath':record['localAssetPath'],'assetSize':record['assetSize'],
        'nativeSize':record['nativeSize'],'assetSha256':record['assetSha256']}

exact, source_hash, reduced, identities = defaultdict(list), defaultdict(list), defaultdict(list), defaultdict(list)
flagged = []
for record in records:
    item = brief(record)
    metric = metrics[record['assetSha256']]
    exact[record['assetSha256']].append(item)
    source_hash[record['sourceSha256']].append(item)
    if metric.get('reducedPixelSha256'): reduced[metric['reducedPixelSha256']].append(item)
    reasons = []
    if metric.get('error'): reasons.append('decode-error')
    else:
        width,height = metric['size']
        if min(width,height) < 100: reasons.append('short-side-under-100px')
        if width/height < .45 or width/height > 2.3: reasons.append('unusual-aspect-ratio')
        if metric['entropy'] < 2.2 or metric['standardDeviation'] < 8: reasons.append('near-blank-low-contrast')
        if metric['bytes'] >= 1_000_000: reasons.append('exceeds-one-million-bytes')
        if not metric['shaVerified']: reasons.append('hash-mismatch')
    if reasons: flagged.append(item | {'flags':reasons, 'metrics':metric})
for card in cards.values():
    if not card.get('number'): continue
    key = tuple(str(card.get(field) or '').lower().strip() for field in ('setSlug','number','driver','subset','parallel','serial'))
    identities[key].append({key:card.get(key) for key in ('slug','name','number','subset','parallel','serial','printRun','setSlug','sourceUrl','imageUrl')})

duplicate_groups = [items for items in exact.values() if len(items)>1]
pixel_groups = [items for items in reduced.values() if len(items)>1 and len({x['assetSha256'] for x in items})>1]
known_wrong = {
    '2020-chrome-f2-cars-base-guanyu-zhou-65': {
        'decision':'exclude-image-keep-card',
        'reason':'Visually reviewed: image clearly says LAURENS VAN HOEPEN / F3 Future Stars; it is the 2024 #65 Laurens van Hoepen front, not 2020 F2 Cars #65 Guanyu Zhou.',
        'correctImageCardSlug':'2024-chrome-f3-drivers-base-laurens-van-hoepen-65'
    },
    '2024-topps-now-base-base-lewis-hamilton-80b': {
        'decision':'exclude-image-keep-card',
        'reason':'Visually reviewed: source is a 25 x 35 pixel Add + placeholder icon, not a trading-card photograph.'
    }
}
reviewed = [brief(record) | known_wrong[cards[record['sourceUrl']]['slug']] for record in records if cards[record['sourceUrl']]['slug'] in known_wrong]
reviewed += [item | {'decision':'keep-image','reason':'Visually reviewed full two-panel Dynasty autograph/relic booklet; wide aspect is original card format, not a crop.'}
    for item in flagged if item['slug'].startswith('2024-dynasty-dynasty-autographed-relic-book-card-base-')]
failure_path = CACHE/'images.json'
failures = json.loads(failure_path.read_text(encoding='utf-8')).get('failures', []) if failure_path.exists() else []
report = {'generatedAt':datetime.now(timezone.utc).isoformat(), 'scope':'All completed local image-records; public source retrieval failures listed separately.',
    'expectedImages':sum(bool(card.get('imageUrl')) for card in cards.values()), 'auditedRecords':len(records),
    'uniqueAssetHashes':len(exact), 'distinctSourceHashes':len(source_hash),
    'maxAssetBytes':max((r['assetBytes'] for r in records), default=0),
    'flagged':flagged, 'exactDuplicateGroups':duplicate_groups, 'sameReducedPixelsGroups':pixel_groups,
    'sourceIdentityGroups':[items for items in identities.values() if len(items)>1],
    'reviewedDecisions':reviewed,
    'exclusions':[{'sourceUrl':item['sourceUrl'],'reason':item['reason']} for item in reviewed if item['decision']=='exclude-image-keep-card'] + [{'sourceUrl':item['sourceUrl'],'reason':item['error']} for item in failures],
    'downloadFailures':failures,
    'policy':'Never alias different subjects, years, subsets, or parallels solely for matching pictures. Source identity duplicates require review; preserve missing directory records for unavailable or mismatched photos. Quality flags need visual review and are not automatic deletion decisions.'}
(CACHE/'image-quality-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n', encoding='utf-8')

samples = []
seen = set()
for item in flagged + [item for group in duplicate_groups for item in group] + [item for group in pixel_groups for item in group]:
    if item['sourceUrl'] not in seen:
        seen.add(item['sourceUrl']); samples.append(item)
samples = samples[:36]
if samples:
    tile_width,tile_height,columns = 210,315,6
    sheet = Image.new('RGB',(columns*tile_width,math.ceil(len(samples)/columns)*tile_height),'#f0f0f0')
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype('C:/Windows/Fonts/arial.ttf',12)
    for index,item in enumerate(samples):
        x,y=(index%columns)*tile_width,(index//columns)*tile_height
        with Image.open(ROOT/item['localAssetPath']) as image:
            image=ImageOps.contain(image.convert('RGB'),(194,245))
            sheet.paste(image,(x+(tile_width-image.width)//2,y+(245-image.height)//2))
        caption = item['slug']
        for line in range(3): draw.text((x+6,y+250+line*16),caption[line*28:(line+1)*28],font=font,fill='black')
        draw.text((x+6,y+300),f"{item['assetSize']} {','.join(item.get('flags',[]))[:14]}",font=font,fill='#900')
    sheet.save(CACHE/'image-quality-contact-sheet.jpg',quality=85)
print(json.dumps({'audited':len(records),'exactDuplicateGroups':len(duplicate_groups),'sameReducedPixelsGroups':len(pixel_groups),'identityGroups':len(report['sourceIdentityGroups']),'flagged':len(flagged),'exclusions':len(report['exclusions']),'maxAssetBytes':report['maxAssetBytes']}))
