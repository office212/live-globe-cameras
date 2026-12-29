#!/usr/bin/env python3
"""Fetch and normalize public camera catalogs for live-globe-cameras.

Strategy (Hanoch, phase 1): cameras ONLY from GitHub repositories/datasets
(raw JSON / GeoJSON committed in repos). No official agency websites in
this phase, not even gap filling. Repos that ship adapters instead of data
(Globescope, OSIRIS) contribute zero rows now; their keyless operator
endpoints are documented as phase-2 candidates in research/catalogs.md.
No API keys, no sign-ups, no private or Shodan/Insecam/ipcrawl/w3b.cam
cameras: every source here is a feed an operator intentionally publishes
for public viewing. Sample-verifying a camera URL from a dataset is fine.

Sources (all GitHub datasets):
  opentrafficcammap        AidanWelch/OpenTrafficCamMap  cameras/USA.json (master)
  opentrafficcammap-v1     same repo, legacy v1 branch (broader, staler)
  open-eagle-eye           stuchapin909/Open-Eagle-Eye   cameras.json
  live-environment-streams william-ricchiuti/Live-Environment-Streams streams.geojson

Output: data/raw/catalogs.json (+ .gz) with per-camera fields:
  id, name, lat, lng, country (ISO2 or null), city, region, source,
  sourceLabel, attribution, imageUrl, streamUrl, type, refreshSec, pageUrl
type is one of traffic/weather/scenic/port/airport/other.

Usage:
  python3 tools/fetch_catalogs.py [--only SUBSTR] [--out PATH]
                                  [--verify-samples N]
Stdlib only. A failing source is reported and skipped, never fatal to others.
"""

import argparse
import collections
import gzip
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

UA = "live-globe-cameras/0.1 (public camera catalog research; contact via github.com/office212/live-globe-cameras)"
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "data" / "raw" / "catalogs.json"

# --------------------------------------------------------------------------
# HTTP helpers
# --------------------------------------------------------------------------

def fetch_bytes(url, timeout=90, retries=2, headers=None, data=None):
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=data, headers={
                "User-Agent": UA,
                "Accept-Encoding": "gzip",
                **(headers or {}),
            })
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body
        except Exception as exc:  # noqa: BLE001 - report and retry/skip
            last = exc
            if attempt < retries:
                time.sleep(2 * (attempt + 1))
    raise last


def fetch_json(url, **kw):
    return json.loads(fetch_bytes(url, **kw).decode("utf-8", "replace"))


def fetch_text(url, **kw):
    return fetch_bytes(url, **kw).decode("utf-8", "replace")


# --------------------------------------------------------------------------
# Record building / validation
# --------------------------------------------------------------------------

TYPES = {"traffic", "weather", "scenic", "port", "airport", "other"}


def valid_coord(lat, lng):
    try:
        lat, lng = float(lat), float(lng)
    except (TypeError, ValueError):
        return None, None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None, None
    if lat == 0 and lng == 0:  # Gulf of Guinea placeholder, see OTCM FAQ
        return None, None
    return round(lat, 6), round(lng, 6)


def clean_country(cc):
    if isinstance(cc, str) and re.fullmatch(r"[A-Z]{2}", cc) and cc != "XX":
        return cc
    return None


def clean_url(url):
    """Repair common dataset URL damage; return None for unusable URLs."""
    if not url or not isinstance(url, str):
        return None
    url = url.strip().replace("\\/", "/").replace("\\\\", "//")
    url = re.sub(r"^(https?):/(?=[^/])", r"\1://", url, flags=re.I)
    if url.startswith("//"):
        url = "https:" + url
    if re.match(r"^[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/|$)", url):
        url = "https://" + url  # bare host/path, scheme missing in dataset
    if not re.match(r"^https?://[^/\s]+", url, re.I):
        return None  # relative path / placeholder icon / query-only junk
    return url


def make_record(*, source, source_label, native_id, name, lat, lng, country,
                city=None, region=None, attribution=None, image_url=None,
                stream_url=None, cam_type="traffic", refresh_sec=None,
                page_url=None):
    lat, lng = valid_coord(lat, lng)
    if not native_id:
        seed = f"{image_url or stream_url or ''}|{name}|{lat}|{lng}"
        native_id = hashlib.sha1(seed.encode()).hexdigest()[:12]
    return {
        "id": f"{source}:{native_id}",
        "name": (str(name).strip() if name else "Unnamed camera")[:200],
        "lat": lat,
        "lng": lng,
        "country": clean_country(country),
        "city": (str(city).strip()[:120] if city else None),
        "region": (str(region).strip()[:120] if region else None),
        "source": source,
        "sourceLabel": source_label,
        "attribution": attribution,
        "imageUrl": clean_url(image_url),
        "streamUrl": clean_url(stream_url),
        "type": cam_type if cam_type in TYPES else "other",
        "refreshSec": int(refresh_sec) if refresh_sec else None,
        "pageUrl": page_url or None,
    }


class SourceResult:
    def __init__(self, source, label, url, license_, attribution):
        self.meta = {"id": source, "label": label, "url": url,
                     "license": license_, "attribution": attribution}
        self.cameras = []
        self.rejected = collections.Counter()
        self.fetched = 0

    def add(self, record):
        if not record["imageUrl"] and not record["streamUrl"]:
            self.rejected["no image or stream URL"] += 1
            return
        self.cameras.append(record)

    def dedupe(self):
        seen, out = set(), []
        for cam in self.cameras:
            key = (cam["id"], cam["imageUrl"], cam["streamUrl"])
            if key in seen:
                self.rejected["duplicate in source"] += 1
                continue
            seen.add(key)
            out.append(cam)
        self.cameras = out


# --------------------------------------------------------------------------
# 1. OpenTrafficCamMap (GitHub dataset, MIT)
# --------------------------------------------------------------------------

def fetch_otcm(branch, source, label):
    url = f"https://raw.githubusercontent.com/AidanWelch/OpenTrafficCamMap/{branch}/cameras/USA.json"
    res = SourceResult(source, label, "https://github.com/AidanWelch/OpenTrafficCamMap",
                       "MIT (dataset); feeds remain operators'",
                       "OpenTrafficCamMap (Aidan Welch), MIT; cite DOI 10.5281/zenodo.24686863")
    data = fetch_json(url, timeout=180)
    for state, counties in data.items():
        for county, cams in (counties or {}).items():
            for cam in cams or []:
                res.fetched += 1
                fmt = cam.get("format")
                if fmt not in ("IMAGE_STREAM", "IMAGE_STREAM_BY_EPOCH_IN_MILLISECONDS", "M3U8", "M3U9"):
                    # UNIQUE_TEXASDOT needs a POST, UNIQUE_NEWJERSEYDOT Wowza
                    # keys, UNIQUE_COLORADODOT DRM: not directly viewable.
                    res.rejected[f"format {fmt} not directly viewable"] += 1
                    continue
                if cam.get("markedForReview") or cam.get("marked_for_review"):
                    res.rejected["markedForReview"] += 1
                    continue
                url_cam = cam.get("url")
                is_stream = fmt in ("M3U8", "M3U9")
                update_ms = cam.get("updateRate") or cam.get("update_rate")
                # master: flat fields; v1: nested location{} + snake_case.
                loc = cam.get("location") if isinstance(cam.get("location"), dict) else {}
                res.add(make_record(
                    source=source, source_label=label, native_id=None,
                    name=cam.get("description") or loc.get("description") or f"{state} camera",
                    lat=cam.get("latitude", loc.get("latitude")),
                    lng=cam.get("longitude", loc.get("longitude")),
                    country="US", city=None,
                    region=state if county in (None, "other") else f"{state} — {county}",
                    attribution="OpenTrafficCamMap (MIT); operator feed",
                    image_url=None if is_stream else url_cam,
                    stream_url=url_cam if is_stream else None,
                    cam_type="traffic",
                    refresh_sec=(update_ms / 1000) if update_ms else None,
                    page_url="https://github.com/AidanWelch/OpenTrafficCamMap",
                ))
    res.dedupe()
    return res


# --------------------------------------------------------------------------
# 2. Open Eagle Eye (GitHub dataset, MIT; GeoNames-derived fields CC BY 4.0)
# --------------------------------------------------------------------------

EAGLE_TYPE = {
    "highway": "traffic", "city": "traffic", "traffic": "traffic",
    "beach": "scenic", "volcano": "scenic", "aurora": "scenic",
    "wildlife": "scenic", "nature": "scenic", "ski_resort": "scenic",
    "stadium": "scenic", "dam": "scenic", "construction": "other",
    "port": "port", "ferry": "port", "airport": "airport",
}


def fetch_eagle():
    source, label = "open-eagle-eye", "Open Eagle Eye registry"
    res = SourceResult(source, label, "https://github.com/stuchapin909/Open-Eagle-Eye",
                       "MIT (registry); some city/country/timezone fields GeoNames CC BY 4.0; feeds remain operators'",
                       "Open Eagle Eye (stuchapin909), MIT; GeoNames CC BY 4.0 where derived")
    data = fetch_json(
        "https://raw.githubusercontent.com/stuchapin909/Open-Eagle-Eye/master/cameras.json",
        timeout=300)
    for cam in data:
        res.fetched += 1
        auth = cam.get("auth")
        if auth is True or (isinstance(auth, dict) and auth.get("required")):
            res.rejected["requires API key/auth"] += 1
            continue
        coords = cam.get("coordinates") or {}
        res.add(make_record(
            source=source, source_label=label, native_id=cam.get("id"),
            name=cam.get("name"), lat=coords.get("lat"), lng=coords.get("lng"),
            country=cam.get("country"), city=cam.get("city"), region=None,
            attribution=f"Open Eagle Eye registry; operator: {cam.get('source_id') or 'see registry'}",
            image_url=cam.get("url"), stream_url=None,
            cam_type=EAGLE_TYPE.get(cam.get("category"), "other"),
            page_url="https://github.com/stuchapin909/Open-Eagle-Eye",
        ))
    res.dedupe()
    return res


# --------------------------------------------------------------------------
# 3. Live-Environment-Streams (GitHub dataset, data CC BY 4.0)
# --------------------------------------------------------------------------

def fetch_les():
    source, label = "live-environment-streams", "Live Environment Streams"
    res = SourceResult(source, label,
                       "https://github.com/william-ricchiuti/Live-Environment-Streams",
                       "Data CC BY 4.0; video belongs to operators (see SOURCES-REVIEW.md)",
                       "Live Environment Streams (William Ricchiuti), CC BY 4.0, plus per-camera operator attribution")
    data = fetch_json(
        "https://raw.githubusercontent.com/william-ricchiuti/Live-Environment-Streams/main/streams.geojson",
        timeout=300)
    for feat in data.get("features", []):
        res.fetched += 1
        p = feat.get("properties") or {}
        coords = (feat.get("geometry") or {}).get("coordinates") or [None, None]
        # hls/mjpeg/mp4 are all streamUrl; none is a still image.
        res.add(make_record(
            source=source, source_label=label, native_id=None,
            name=p.get("display_name") or p.get("name"),
            lat=coords[1] if len(coords) > 1 else None,
            lng=coords[0] if coords else None,
            country=p.get("country_code"), city=None, region=None,
            attribution=p.get("attribution") or "Live Environment Streams (CC BY 4.0)",
            image_url=None, stream_url=p.get("url"),
            cam_type="traffic" if p.get("scene_type") in ("traffic", "highway") else "other",
            page_url="https://github.com/william-ricchiuti/Live-Environment-Streams",
        ))
    res.dedupe()
    return res


# NOTE (phase 1): Globescope and OSIRIS ship adapters, not datasets, and
# Argus's dataset is a bulk OpenCCTV harvest. Their operator endpoints are
# documented as phase-2 candidates in research/catalogs.md and are
# deliberately NOT fetched here: phase 1 is GitHub datasets only.

FETCHERS = [
    ("opentrafficcammap", lambda: fetch_otcm(
        "master", "opentrafficcammap", "OpenTrafficCamMap (master)")),
    ("opentrafficcammap-v1", lambda: fetch_otcm(
        "v1", "opentrafficcammap-v1", "OpenTrafficCamMap (legacy v1)")),
    ("open-eagle-eye", fetch_eagle),
    ("live-environment-streams", fetch_les),
]

# --------------------------------------------------------------------------
# Stats + sample verification
# --------------------------------------------------------------------------

def source_stats(res):
    cams = res.cameras
    n = len(cams)
    countries = collections.Counter(c["country"] for c in cams if c["country"])
    return {
        "source": res.meta["id"],
        "fetched": res.fetched,
        "kept": n,
        "rejected": dict(res.rejected),
        "countries": dict(countries.most_common()),
        "withCoordinatesPct": round(100 * sum(
            1 for c in cams if c["lat"] is not None) / n, 2) if n else 0,
        "withImagePct": round(100 * sum(
            1 for c in cams if c["imageUrl"]) / n, 2) if n else 0,
        "withStreamPct": round(100 * sum(
            1 for c in cams if c["streamUrl"]) / n, 2) if n else 0,
        "types": dict(collections.Counter(c["type"] for c in cams)),
    }


def probe(url, timeout=20):
    """HEAD, falling back to a capped GET. Returns (status, content_type)."""
    for method in ("HEAD", "GET"):
        try:
            req = urllib.request.Request(url, method=method, headers={
                "User-Agent": UA,
                **({"Range": "bytes=0-65535"} if method == "GET" else {}),
            })
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if method == "GET":
                    resp.read(65536)
                return resp.status, resp.headers.get("Content-Type")
        except urllib.error.HTTPError as exc:
            if method == "HEAD" and exc.code in (403, 405, 501):
                continue
            return exc.code, exc.headers.get("Content-Type") if exc.headers else None
        except Exception as exc:  # noqa: BLE001
            if method == "HEAD":
                continue
            return f"error: {type(exc).__name__}: {exc}", None
    return "error: unreachable", None


def verify_samples(cameras, total):
    """Deterministic stratified sample: spread picks across each source."""
    by_source = collections.defaultdict(list)
    for cam in cameras:
        by_source[cam["source"]].append(cam)
    picks = []
    sources = sorted(by_source)
    per = max(1, total // max(1, len(sources)))
    for source in sources:
        cams = by_source[source]
        idxs = sorted({0, len(cams) // 2, len(cams) - 1} |
                      {int(i * len(cams) / per) for i in range(per)})
        picks.extend(cams[i] for i in idxs[:per])
    results = []
    for cam in picks[:total] if len(picks) > total else picks:
        url = cam["imageUrl"] or cam["streamUrl"]
        status, ctype = probe(url)
        results.append({"source": cam["source"], "name": cam["name"],
                        "url": url, "kind": "image" if cam["imageUrl"] else "stream",
                        "status": status, "contentType": ctype})
        print(f"  sample {cam['source']}: {status} {ctype} {url}")
    return results


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--only", help="only sources whose id contains this substring")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--verify-samples", type=int, default=0,
                    help="probe N sample camera URLs and record results")
    args = ap.parse_args()

    results, failures = [], {}
    for source_id, fetcher in FETCHERS:
        if args.only and args.only not in source_id:
            continue
        print(f"[{source_id}] fetching...", flush=True)
        try:
            res = fetcher()
        except Exception as exc:  # noqa: BLE001
            failures[source_id] = f"{type(exc).__name__}: {exc}"
            print(f"[{source_id}] FAILED: {failures[source_id]}")
            continue
        stats = source_stats(res)
        print(f"[{source_id}] fetched={stats['fetched']} kept={stats['kept']} "
              f"countries={len(stats['countries'])} coords={stats['withCoordinatesPct']}% "
              f"image={stats['withImagePct']}% stream={stats['withStreamPct']}%")
        results.append((res, stats))

    cameras = [cam for res, _ in results for cam in res.cameras]
    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "note": ("Raw normalized catalogs; duplicates across sources are "
                 "intentional at this stage. Only intentionally public "
                 "operator feeds; no Insecam/Shodan/ipcrawl/w3b.cam rows."),
        "sources": [{**res.meta, "count": len(res.cameras)} for res, _ in results],
        "failures": failures,
        "stats": [stats for _, stats in results],
        "totalCameras": len(cameras),
        "cameras": cameras,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out.write_text(text, encoding="utf-8")
    gz_path = out.with_suffix(out.suffix + ".gz")
    gz_path.write_bytes(gzip.compress(text.encode("utf-8"), compresslevel=9))
    print(f"\nwrote {out} ({out.stat().st_size/1e6:.1f} MB), "
          f"{gz_path.name} ({gz_path.stat().st_size/1e6:.1f} MB), "
          f"{len(cameras)} cameras, failures: {failures or 'none'}")

    if args.verify_samples:
        print(f"verifying ~{args.verify_samples} sample URLs...")
        samples = verify_samples(cameras, args.verify_samples)
        sample_path = ROOT / "research" / "sample-checks.json"
        sample_path.parent.mkdir(parents=True, exist_ok=True)
        sample_path.write_text(json.dumps(
            {"checkedAt": datetime.now(timezone.utc).isoformat(),
             "samples": samples}, indent=2, ensure_ascii=False), encoding="utf-8")
        ok = sum(1 for s in samples if s["status"] in (200, 206))
        print(f"samples: {ok}/{len(samples)} returned 200/206 -> {sample_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
