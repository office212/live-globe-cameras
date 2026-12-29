#!/usr/bin/env python3
"""Fetch/normalize official public camera feeds -> data/raw/official.json

PHASE 1 (Hanoch decision 2026-12-28): cameras ONLY from GitHub
repositories/datasets. No official agency websites are fetched at all in
this phase, not even for gap filling; those feeds are documented as phase 2
candidates in research/official-feeds.md. (Sample-verifying image/stream
URLs that come from the GitHub datasets is allowed and done with --verify.)
Only cameras intentionally published for public viewing by operators/agencies.
Insecam / Shodan / ipcrawl / w3b.cam rows are explicitly excluded.
No API keys, no sign-ups. Stdlib only.

Usage: python3 tools/fetch_official.py [--verify N]
"""
import argparse, collections, datetime, gzip, json, re, sys, time
import urllib.request, urllib.error, urllib.parse
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "official.json"
UA = "live-globe-cameras/0.1 (public official camera registry; contact via GitHub office212/live-globe-cameras)"

def fetch(url, headers=None, data=None, timeout=45, retries=2):
    h = {"User-Agent": UA, "Accept": "application/json,*/*", "Accept-Encoding": "gzip"}
    if headers: h.update(headers)
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=h, data=data)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                b = r.read()
                if r.headers.get("Content-Encoding") == "gzip" or b[:2] == b"\x1f\x8b":
                    b = gzip.decompress(b)
                return b
        except Exception as e:  # noqa: BLE001 - report per-source, keep going
            last = e
            if attempt < retries: time.sleep(1.5 * (attempt + 1))
    raise last

def fetch_json(url, **kw):
    return json.loads(fetch(url, **kw).decode("utf-8", "ignore"))

def cam(**kw):
    base = dict(id=None, name=None, lat=None, lng=None, country=None, city=None,
                region=None, source=None, sourceLabel=None, imageUrl=None,
                streamUrl=None, type="traffic", refreshSec=60, pageUrl=None,
                attribution=None)
    base.update(kw)
    return base

def valid(c):
    try:
        lat, lng = float(c["lat"]), float(c["lng"])
    except (TypeError, ValueError):
        return False
    if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
        return False
    c["lat"], c["lng"] = round(lat, 6), round(lng, 6)
    return bool(c["name"])

# ---------- 1. GitHub raw datasets first ----------
def gh_gordios():
    """gordios45/collector data/cameras.json seed. TrafficVision (Oklahoma
    DOT/OU ITS public streams) only; the 91 Insecam rows are EXCLUDED."""
    d = fetch_json("https://raw.githubusercontent.com/gordios45/collector/main/data/cameras.json")
    out, excluded = [], 0
    for i, r in enumerate(d.get("cameras", [])):
        if r.get("source") != "TrafficVision":
            excluded += 1
            continue
        out.append(cam(id=f"gordios-trafficvision:{i}", name=r.get("name"),
            lat=r.get("lat"), lng=r.get("lon"), country=r.get("country") or "US",
            city=r.get("city"), region=r.get("state"),
            source="github-gordios45-trafficvision",
            sourceLabel="Oklahoma TrafficVision via gordios45/collector",
            streamUrl=r.get("streamUrl"), type="traffic", refreshSec=None,
            pageUrl="https://www.oktraffic.org/",
            attribution="Oklahoma DOT / OU ITS TrafficVision"))
    print(f"  (excluded {excluded} non-TrafficVision/Insecam seed rows)", file=sys.stderr)
    return out

def gh_opentrafficcammap():
    """AidanWelch/OpenTrafficCamMap cameras/USA.json (MIT), listed in
    gordios45/collector SOURCES.md. US state DOT cameras by state/county."""
    d = fetch_json("https://raw.githubusercontent.com/AidanWelch/OpenTrafficCamMap/master/cameras/USA.json")
    out = []
    for state, counties in d.items():
        for county, rows in (counties or {}).items():
            for i, r in enumerate(rows or []):
                url = r.get("url") or ""
                is_stream = r.get("format") == "M3U8" or url.endswith(".m3u8")
                out.append(cam(id=f"otcm:{state}:{county}:{i}",
                    name=r.get("description"), lat=r.get("latitude"), lng=r.get("longitude"),
                    country="US", city=None if county == "other" else county, region=state,
                    source="github-opentrafficcammap",
                    sourceLabel="OpenTrafficCamMap (US DOT cameras)",
                    imageUrl=None if is_stream else url or None,
                    streamUrl=url if is_stream else None,
                    type="traffic", refreshSec=r.get("updateRate") or 60,
                    pageUrl="https://github.com/AidanWelch/OpenTrafficCamMap",
                    attribution=f"{state} DOT via OpenTrafficCamMap"))
    return out

def gh_bzsasson():
    """bzsasson/traffic-camera-sources cameras.geojson (CC BY 4.0 registry).
    NOTE: locations + official page URL only; the repo deliberately carries
    no image/stream URLs, so imageUrl/streamUrl are null for these rows."""
    d = fetch_json("https://raw.githubusercontent.com/bzsasson/traffic-camera-sources/main/data/cameras.geojson")
    out = []
    for f in d.get("features", []):
        p, coords = f.get("properties", {}), (f.get("geometry") or {}).get("coordinates") or [None, None]
        out.append(cam(id=f"bzsasson:{p.get('id')}", name=p.get("name"),
            lat=coords[1], lng=coords[0], country="US", city=None, region=p.get("state"),
            source="github-bzsasson-traffic-camera-sources",
            sourceLabel="traffic-camera-sources registry (official 511/DOT)",
            imageUrl=None, streamUrl=None, type="traffic", refreshSec=None,
            pageUrl=p.get("official_url"), attribution=p.get("attribution")))
    return out


def gh_osiris_aprr():
    """simplifaisoul/osiris src/app/api/cctv/aprr.generated.ts (MIT repo):
    APRR/AREA French motorway webcams with direct Viewsurf stream URLs.
    Other OSIRIS generated catalogues are NOT ingested: Mississippi/West
    Virginia rows point at OSIRIS-relative proxy paths, South Africa is a
    label map without coordinates, Vancouver is a picture-name map without
    coordinates, Taiwan rivers have no stable image URL in the dataset.
    Globescope has no camera dataset in-repo (adapters only) -> phase 2."""
    text = fetch("https://raw.githubusercontent.com/simplifaisoul/osiris/master/src/app/api/cctv/aprr.generated.ts").decode("utf-8", "ignore")
    out = []
    for line in text.splitlines():
        line = line.strip().rstrip(",")
        if not line.startswith('{"id":"aprr-'):
            continue
        r = json.loads(line)
        out.append(cam(id=f"osiris-aprr:{r['id']}", name=r.get("name"),
            lat=r.get("lat"), lng=r.get("lng"), country="FR", city=r.get("city"),
            region=None, source="github-osiris-aprr",
            sourceLabel="APRR/AREA motorway webcams via OSIRIS dataset",
            imageUrl=None, streamUrl=r.get("stream_url"), type="traffic",
            refreshSec=25, pageUrl=r.get("external_url"),
            attribution="APRR / AREA"))
    return out

SOURCES = [
    ("github-gordios45-trafficvision", gh_gordios),
    ("github-opentrafficcammap", gh_opentrafficcammap),
    ("github-bzsasson-traffic-camera-sources", gh_bzsasson),
    ("github-osiris-aprr", gh_osiris_aprr),
]

def verify(cameras, n):
    """Sample ~n image/stream URLs spread across sources; report status."""
    by_src = collections.defaultdict(list)
    for c in cameras:
        if c["imageUrl"] or c["streamUrl"]:
            by_src[c["source"]].append(c)
    sample, sources = [], sorted(by_src)
    i = 0
    while len(sample) < n and sources:
        progressed = False
        for s in sources:
            if i < len(by_src[s]) and len(sample) < n:
                sample.append(by_src[s][i]); progressed = True
        if not progressed: break
        i += 7  # stride so samples are not all the first cameras
    results = []
    for c in sample:
        url = c["imageUrl"] or c["streamUrl"]
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-2047"})
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read(2048)
                results.append(dict(source=c["source"], url=url, status=r.status,
                                    contentType=r.headers.get("Content-Type"), bytes=len(body), ok=200 <= r.status < 400))
        except Exception as e:
            results.append(dict(source=c["source"], url=url, status=None, error=str(e)[:160], ok=False))
    return results

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify", type=int, default=30)
    args = ap.parse_args()
    cameras, report = [], {}
    for name, fn in SOURCES:
        t0 = time.time()
        try:
            rows = [c for c in fn() if valid(c)]
            seen, dedup = set(), []
            for c in rows:
                if c["id"] in seen: continue
                seen.add(c["id"]); dedup.append(c)
            cameras.extend(dedup)
            report[name] = dict(count=len(dedup), seconds=round(time.time() - t0, 1), error=None)
            print(f"{name}: {len(dedup)}", file=sys.stderr)
        except Exception as e:  # noqa: BLE001
            report[name] = dict(count=0, seconds=round(time.time() - t0, 1), error=str(e)[:300])
            print(f"{name}: FAILED {e}", file=sys.stderr)
    countries = collections.Counter(c["country"] for c in cameras)
    verification = verify(cameras, args.verify) if args.verify else []
    payload = dict(
        generatedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        total=len(cameras),
        withImageOrStream=sum(1 for c in cameras if c["imageUrl"] or c["streamUrl"]),
        bySource={k: v["count"] for k, v in report.items()},
        byCountry=dict(sorted(countries.items())),
        sourceReport=report,
        verification=dict(sampled=len(verification), ok=sum(1 for v in verification if v["ok"]),
                          failures=[v for v in verification if not v["ok"]], results=verification),
        cameras=cameras,
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: payload[k] for k in ("total", "withImageOrStream", "bySource", "byCountry")}, indent=1))
    print(f"verify: {payload['verification']['ok']}/{len(verification)} ok")
    for f in payload["verification"]["failures"]:
        print("  FAIL", f["source"], f.get("status"), f.get("error", ""), f["url"][:140])
    print(f"wrote {OUT}")

if __name__ == "__main__":
    main()
