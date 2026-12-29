#!/usr/bin/env python3
"""Polite rotating health check. Writes data/health.json.

Each run checks 1/7 of the cameras, so every camera is visited about once a
week, plus the ones that failed last time. At most one request at a time per
host, with a pause between requests, reading only the first bytes.

Only a clear "not there" counts as a failure: 404, 410, or an answer that is
not an image/playlist. 401/403/429/5xx, timeouts and network errors say more
about the checker than about the camera, so they never mark a camera as dead.
A camera is "dead" after 3 failed runs in a row; one good answer clears it.
Dead cameras stay in the app, but go last in lists and out of Surprise Me.

    python3 tools/check_health.py [--limit N] [--dry-run]
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlparse

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data' / 'cameras'
OUT = ROOT / 'data' / 'health.json'
SLICES = 7
STRIKES = 3
HOST_PAUSE = 0.5
TIMEOUT = 12
BUDGET_SEC = 45 * 60
UA = 'Mozilla/5.0 (compatible; live-globe-cameras health check)'
M32 = 0xFFFFFFFF


def cam_key(url):
    """cyrb53 in base 36. Must match camKey() in js/app.js and MainActivity."""
    h1, h2 = 0xDEADBEEF, 0x41C6CE57
    raw = url.encode('utf-16-le')
    for i in range(0, len(raw), 2):
        ch = raw[i] | raw[i + 1] << 8
        h1 = ((h1 ^ ch) * 2654435761) & M32
        h2 = ((h2 ^ ch) * 1597334677) & M32
    a = (((h1 ^ h1 >> 16) * 2246822507) & M32) ^ (((h2 ^ h2 >> 13) * 3266489909) & M32)
    b = (((h2 ^ h2 >> 16) * 2246822507) & M32) ^ (((a ^ a >> 13) * 3266489909) & M32)
    n = (b & 0x1FFFFF) << 32 | a
    out = ''
    while True:
        n, r = divmod(n, 36)
        out = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + out
        if not n:
            return out


def classify(status, ctype, head):
    if status in (404, 410):
        return 'bad'
    if status not in (200, 206):
        return 'unknown'
    if not head:
        return 'unknown'
    if 'text/html' in ctype or head.lstrip()[:1] == b'<' and b'svg' not in head[:200].lower():
        return 'bad'
    return 'ok'


def probe(url):
    """'ok', 'bad' or 'unknown'."""
    req = urllib.request.Request(quote(url, safe="%/:=&?~#+!$,;'@()*[]"), headers={'User-Agent': UA})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return classify(r.status, (r.headers.get('Content-Type') or '').lower(), r.read(512))
    except urllib.error.HTTPError as e:
        return classify(e.code, '', b'')
    except Exception:
        return 'unknown'


def update(fails, results):
    """Apply one run's results to {key: strikes}."""
    fails = dict(fails)
    for key, result in results.items():
        if result == 'ok':
            fails.pop(key, None)
        elif result == 'bad':
            fails[key] = min(STRIKES, fails.get(key, 0) + 1)
    return fails


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    index = json.loads((DATA / 'index.json').read_text(encoding='utf-8'))
    # same URL the app keys on: the image if there is one, else the stream
    urls = {}
    for name in index['chunks']:
        for t in json.loads((DATA / name).read_text(encoding='utf-8')):
            url = t[6] or t[7]
            urls[cam_key(url)] = url
    old = json.loads(OUT.read_text(encoding='utf-8')) if OUT.exists() else {}
    fails = {k: n for k, n in old.get('fails', {}).items() if k in urls}

    day = datetime.now(timezone.utc).toordinal() % SLICES
    todo = [k for k in urls if k in fails or int(k, 36) % SLICES == day]
    if args.limit:
        todo = sorted(todo)[:args.limit]
    by_host = defaultdict(list)
    for k in todo:
        by_host[urlparse(urls[k]).netloc].append(k)

    results = {}
    stop_at = time.monotonic() + BUDGET_SEC

    def run_host(keys):
        for k in keys:
            if time.monotonic() > stop_at:
                return
            results[k] = probe(urls[k])
            time.sleep(HOST_PAUSE)

    with ThreadPoolExecutor(24) as pool:
        list(pool.map(run_host, sorted(by_host.values(), key=len, reverse=True)))

    # If a whole host "fails", it is an outage or a block, not dead cameras.
    for host, keys in by_host.items():
        got = [results[k] for k in keys if k in results]
        if len(got) >= 20 and got.count('bad') == len(got):
            print(f'  {host}: all {len(got)} failed, ignored this run')
            for k in keys:
                results.pop(k, None)

    fails = update(fails, results)
    dead = sum(1 for n in fails.values() if n >= STRIKES)
    print(f'checked {len(results)}/{len(todo)} on {len(by_host)} hosts:', dict(Counter(results.values())), f'dead={dead}')
    if not args.dry_run:
        OUT.write_text(json.dumps({
            'updated': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
            'strikes': STRIKES, 'fails': dict(sorted(fails.items())),
        }, separators=(',', ':')) + '\n', encoding='utf-8')
    return 0


if __name__ == '__main__':
    sys.exit(main())
