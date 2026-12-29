#!/usr/bin/env python3
"""Merge normalized camera sources (data/raw/*.json), dedupe, and write the
compact chunked dataset the app loads (data/cameras/).

Each raw file is a JSON array of objects:
  name, lat, lng, country (ISO2), city, region, source, sourceLabel,
  imageUrl, streamUrl, type, refreshSec, pageUrl

Dedupe: same image/stream URL, or same rounded coordinates + similar name.
The richer record wins (stream+image > image > stream, longer name).
"""
import json, re, sys
from pathlib import Path
from collections import Counter

from cleaning import clean

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / 'data' / 'raw'
OUT = ROOT / 'data' / 'cameras'
CHUNK_SIZE = 6000

SOURCE_META = {
    # filled/extended by research; label + license shown in the app About sheet
    'opentrafficcammap': ('OpenTrafficCamMap', 'MIT dataset; images belong to the publishing authorities'),
    'open-eagle-eye': ('Open Eagle Eye', 'MIT registry, GeoNames CC BY 4.0 derived fields; images belong to the publishing operators'),
    'live-environment-streams': ('Live Environment Streams', 'Data CC BY 4.0 with per-camera operator attribution; streams belong to road authorities'),
    'globescope': ('Globescope sources', 'MIT code; each feed under its provider terms'),
    'osiris': ('OSIRIS adapters', 'MIT; feeds belong to the operators (TfL, Caltrans, HK, Taiwan, NZ)'),
    'traffic-camera-sources': ('traffic-camera-sources', 'Official US DOT/511 feeds'),
    'nyc-dot': ('NYC DOT', 'NYC DOT public webcams'),
    'caltrans': ('Caltrans', 'Caltrans CCTV, public'),
    'tfl-jamcams': ('TfL JamCams', 'Transport for London open data'),
    'fintraffic': ('Fintraffic / Digitraffic', 'CC BY 4.0 (Fintraffic)'),
    'opentrafficcammap-v1': ('OpenTrafficCamMap (legacy v1)', 'MIT dataset; images belong to the publishing authorities'),
    'github-opentrafficcammap': ('OpenTrafficCamMap (US DOT cameras)', 'MIT dataset; images belong to the publishing authorities'),
    'github-gordios45-trafficvision': ('Oklahoma TrafficVision via gordios45/collector', 'Apache-2.0 collector; Oklahoma DOT / OU ITS TrafficVision feed'),
    'github-osiris-aprr': ('APRR/AREA motorway webcams via OSIRIS', 'MIT dataset; APRR/AREA operator feed'),
    'github-bzsasson-traffic-camera-sources': ('traffic-camera-sources registry', 'CC BY 4.0; locations only, no media URLs, not shipped'),
    'windy': ('Windy Webcams', 'Windy Webcams API terms; requires API key'),
}

def norm_name(s):
    return re.sub(r'[^a-z0-9\u0590-\u05ff]+', '', (s or '').lower())

def richness(c):
    return (2 if c.get('streamUrl') else 0) + (2 if c.get('imageUrl') else 0) \
        + (1 if c.get('city') else 0) + min(1, len(c.get('name') or '') / 40)

FIELDS = ('name', 'lat', 'lng', 'country', 'city', 'source', 'imageUrl',
          'streamUrl', 'type', 'refreshSec', 'pageUrl', 'region', 'approx')

def from_tuple(t):
    return dict(zip(FIELDS, list(t) + [0] * (len(FIELDS) - len(t))))

def write_chunks(cams):
    """Write chunk-*.json. A 13th field (1) is added only for approximate locations."""
    for old in OUT.glob('chunk-*.json'):
        old.unlink()
    chunks = []
    for i in range(0, len(cams), CHUNK_SIZE):
        tuples = [[
            c.get('name') or 'מצלמה', c['lat'], c['lng'], c.get('country') or '',
            c.get('city') or '', c['source'], c.get('imageUrl') or '',
            c.get('streamUrl') or '', c.get('type') or 'other',
            int(c.get('refreshSec') or 60), c.get('pageUrl') or '', c.get('region') or ''
        ] + ([1] if c.get('approx') else []) for c in cams[i:i + CHUNK_SIZE]]
        name = f'chunk-{len(chunks):02d}.json'
        (OUT / name).write_text(json.dumps(tuples, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        chunks.append(name)
    return chunks

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    raw_files = sorted(RAW.glob('*.json'))
    if not raw_files:
        print('No data/raw/*.json found. Run the fetch tools first.', file=sys.stderr)
        return 1
    per_source_raw = Counter()
    merged = {}
    url_index = {}
    total_raw = 0
    for path in raw_files:
        try:
            items = json.loads(path.read_text(encoding='utf-8'))
        except Exception as e:
            print(f'SKIP {path.name}: {e}', file=sys.stderr)
            continue
        if isinstance(items, dict):
            items = items.get('cameras', [])
        for c in items:
            total_raw += 1
            src = c.get('source') or path.stem
            c['source'] = src
            per_source_raw[src] += 1
            try:
                lat, lng = float(c['lat']), float(c['lng'])
            except (KeyError, TypeError, ValueError):
                continue
            if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
                continue
            ALLOWED_SOURCES = {
                'open-eagle-eye', 'opentrafficcammap-v1', 'opentrafficcammap',
                'github-opentrafficcammap', 'live-environment-streams',
                'github-gordios45-trafficvision', 'windy',
            }
            if src not in ALLOWED_SOURCES:
                continue  # allowlist: never ship a raw file by accident
            if 'skylinewebcams' in str(c.get('imageUrl') or '') + str(c.get('streamUrl') or ''):
                continue  # commercial operator, rejected in sources.md
            # https media only: http is mixed-content blocked on GitHub Pages,
            # so http-only cameras would be dead pictures. Drop them honestly.
            for field in ('imageUrl', 'streamUrl'):
                if c.get(field) and not str(c[field]).startswith('https://'):
                    c[field] = ''
            if not (c.get('imageUrl') or c.get('streamUrl')):
                continue
            c['lat'], c['lng'] = round(lat, 5), round(lng, 5)
            c['country'] = (c.get('country') or '').upper()[:2]
            key = (round(lat, 3), round(lng, 3), norm_name(c.get('name'))[:24])
            url = c.get('imageUrl') or c.get('streamUrl')
            existing_key = url_index.get(url) if url else None
            target = existing_key or (key if key in merged else None)
            if target is None:
                merged[key] = c
                if url:
                    url_index[url] = key
            else:
                old = merged[target]
                # keep richer record, but preserve any fields the winner lacks
                winner, loser = (c, old) if richness(c) > richness(old) else (old, c)
                for field in ('imageUrl', 'streamUrl', 'city', 'region', 'pageUrl', 'country'):
                    if not winner.get(field) and loser.get(field):
                        winner[field] = loser[field]
                merged[target] = winner
    cams, clean_stats = clean(list(merged.values()))
    print('cleaning:', clean_stats)
    cams = sorted(cams, key=lambda c: (c.get('country') or 'ZZ', c.get('city') or '', c.get('name') or ''))
    per_source = Counter(c['source'] for c in cams)
    per_country = Counter(c['country'] for c in cams if c['country'])
    chunks = write_chunks(cams)
    sources = {}
    for src, count in per_source.most_common():
        label, lic = SOURCE_META.get(src, (src, ''))
        # prefer a label carried by the data itself
        sample = next((c for c in cams if c['source'] == src and c.get('sourceLabel')), None)
        if sample:
            label = sample['sourceLabel']
        sources[src] = {'label': label, 'license': lic, 'count': count, 'rawCount': per_source_raw[src]}
    index = {
        'total': len(cams),
        'rawTotal': total_raw,
        'countries': len(per_country),
        'withImage': sum(1 for c in cams if c.get('imageUrl')),
        'withStream': sum(1 for c in cams if c.get('streamUrl')),
        'sources': sources,
        'topCountries': per_country.most_common(30),
        'chunks': chunks,
    }
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'raw={total_raw} deduped={len(cams)} countries={len(per_country)} chunks={len(chunks)}')
    for src, count in per_source.most_common():
        print(f'  {src}: {count} (raw {per_source_raw[src]})')
    print('top countries:', per_country.most_common(15))
    for name in chunks:
        size = (OUT / name).stat().st_size
        print(f'  {name}: {size/1e6:.2f} MB')
    return 0

if __name__ == '__main__':
    sys.exit(main())
