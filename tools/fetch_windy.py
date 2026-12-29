#!/usr/bin/env python3
"""Windy Webcams adapter, approved by Hanoch on 2026-12-28.

The free Windy tier is a runtime API, not a static dataset:
- image URL tokens expire after about 10 minutes;
- listing offset is capped at 1,000;
- API data/content redistribution is forbidden;
- every image must link to its Windy webcam page/player and credit
  "Webcams provided by windy.com — add a webcam".

Therefore this tool only fetches a fresh, country-scoped snapshot into
data/raw/ (gitignored) for verification and for a server-side runtime
proxy to mirror. Do NOT publish the resulting expiring image URLs in the
static GitHub Pages dataset or APK. The production integration must call
Windy on page/app load through a proxy that holds the key as a secret.

Usage, with the key supplied only through the environment:
    WINDY_API_KEY=... python3 tools/fetch_windy.py
    WINDY_API_KEY=... WINDY_COUNTRIES=IL,US python3 tools/fetch_windy.py

Default scope is Israel (IL), the gap this integration was approved for.
The key is never written to disk or printed.
"""
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "windy.json"
ATTRIBUTION = "Webcams provided by windy.com — add a webcam"
FREE_OFFSET_CAP = 1000
PAGE_LIMIT = 50


def main():
    key = os.environ.get("WINDY_API_KEY", "").strip()
    if not key:
        print("Windy Webcams: no WINDY_API_KEY in environment.")
        print("Nothing was fetched. Supply the approved key only through "
              "the environment or a secret store; never commit it.")
        return 0

    countries = os.environ.get("WINDY_COUNTRIES", "IL").strip().upper()
    cams = []
    offset = 0
    fetched_at = datetime.now(timezone.utc).isoformat()

    while offset <= FREE_OFFSET_CAP:
        params = {
            "limit": PAGE_LIMIT,
            "offset": offset,
            "include": "location,images,urls,categories,player",
            "lang": "en",
        }
        if countries:
            params["countries"] = countries
        url = ("https://api.windy.com/webcams/api/v3/webcams?"
               + urllib.parse.urlencode(params))
        req = urllib.request.Request(
            url,
            headers={
                "x-windy-api-key": key,
                "Accept": "application/json",
                "User-Agent": "live-globe-cameras/0.1",
            },
        )
        with urllib.request.urlopen(req, timeout=30) as response:
            data = json.load(response)

        batch = data.get("webcams", []) if isinstance(data, dict) else []
        if not batch:
            break

        for webcam in batch:
            loc = webcam.get("location") or {}
            if loc.get("latitude") is None or loc.get("longitude") is None:
                continue
            cats = [c.get("id", "") for c in (webcam.get("categories") or [])]
            current = (webcam.get("images") or {}).get("current") or {}
            image_url = current.get("preview") or current.get("thumbnail") or current.get("icon") or ""
            detail_url = (webcam.get("urls") or {}).get("detail") or ""
            cams.append({
                "name": webcam.get("title") or "Windy webcam",
                "lat": loc["latitude"],
                "lng": loc["longitude"],
                "country": loc.get("country_code") or "",
                "city": loc.get("city") or "",
                "region": loc.get("region") or "",
                "source": "windy",
                "sourceLabel": "Windy Webcams",
                "attribution": ATTRIBUTION,
                "imageUrl": image_url,
                "streamUrl": "",
                "type": "scenic" if any(
                    token in category
                    for category in cats
                    for token in ("landscape", "beach", "mountain", "city")
                ) else "other",
                "refreshSec": 300,
                "pageUrl": detail_url,
                "windyId": webcam.get("webcamId"),
                "fetchedAt": fetched_at,
                "imageUrlExpiresInMinutes": 10,
            })

        offset += len(batch)
        print(f"  fetched {offset} Windy cameras for {countries or 'all countries'}")
        if len(batch) < PAGE_LIMIT:
            break

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(cams, ensure_ascii=False), encoding="utf-8")
    israel = sum(1 for cam in cams if cam.get("country") == "IL")
    print(f"Windy: wrote {len(cams)} cameras ({israel} Israel) to {OUT}")
    print("Reminder: image URLs expire in about 10 minutes and API data "
          "must not be redistributed in the static dataset.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
