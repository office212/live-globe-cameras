"""Data cleaning shared by build_data.py and clean_data.py.

Works on normalized camera dicts (name, lat, lng, country, city, imageUrl,
streamUrl, ...). Nothing is geocoded or guessed: a camera is moved only when
another row from the same road site already carries the real coordinates;
otherwise it keeps its place and is marked approx=1, which the app shows as
"מיקום משוער".
"""
import html
import re
from collections import defaultdict

# Points where a source put many unrelated cameras because it only knew the
# state or city. Verified by hand against the camera names.
FALLBACK_POINTS = {
    (42.5, -107.5),          # Wyoming, state centre
    (-23.5505, -46.6333),    # Sao Paulo, city centre
    (39.91338, -104.99),     # Colorado, unrelated highways on one point
    (51.47506, -3.17166),    # Cardiff, city centre
    (51.57435, -2.70034),    # Newport, M4 cameras from Port Talbot to Newport
}
# Every camera on this host is placed on the nearest big city, not on its road.
CITY_LEVEL_HOSTS = ('cdn-livecamera-pic.drivetraffic.jp',)
MAX_SITE_SPREAD_DEG = 0.1


def text(value):
    s = html.unescape(html.unescape(str(value or '')))
    s = re.sub(r"(?<=\w)'S\b", "'s", s)
    return re.sub(r'\s+', ' ', s).strip()


def city(value):
    """Road fragments such as "/ Wyo 110 Junction" are not city names."""
    s = text(value)
    return s if not s or s[0].isalnum() else ''


def norm(value):
    return re.sub(r'\W+', ' ', text(value).lower()).strip()


def site(name):
    """"US 26 Kinnear Junction - West" -> "us 26 kinnear junction"."""
    return norm(re.split(r' - (?=[^-]*$)', text(name))[0])


def is_fallback(cam):
    return (cam['lat'], cam['lng']) in FALLBACK_POINTS


def clean(cams):
    """Return (cleaned cameras, stats). Input dicts are modified in place."""
    stats = dict(text=0, relocated=0, duplicates=0, approx=0)
    for c in cams:
        before = (c.get('name'), c.get('city'))
        c['name'], c['city'] = text(c.get('name')), city(c.get('city'))
        stats['text'] += before != (c['name'], c['city'])

    # Wyoming: one source has working images on the state centre, another has
    # the right coordinates for the same sites with dead image links.
    is_wy = lambda c: 'wyoroad.info/' in (c.get('imageUrl') or '')
    points, twins = defaultdict(list), defaultdict(list)
    for i, c in enumerate(cams):
        if is_wy(c) and not is_fallback(c):
            points[site(c['name'])].append((c['lat'], c['lng']))
            twins[norm(c['name'])].append(i)
    drop = set()
    for c in cams:
        if not (is_wy(c) and is_fallback(c)):
            continue
        pts = points.get(site(c['name']))
        if not pts:
            continue
        lats, lngs = [p[0] for p in pts], [p[1] for p in pts]
        if max(lats) - min(lats) > MAX_SITE_SPREAD_DEG or max(lngs) - min(lngs) > MAX_SITE_SPREAD_DEG:
            continue
        c['lat'], c['lng'] = pts[0]
        stats['relocated'] += 1
        # same camera listed twice: keep the row whose image still works
        drop.update(i for i in twins.get(norm(c['name']), []) if 'webcams.wyoroad.info/' in cams[i]['imageUrl'])
    stats['duplicates'] = len(drop)
    out = [c for i, c in enumerate(cams) if i not in drop]
    for c in out:
        c['approx'] = int(is_fallback(c) or any(h in (c.get('imageUrl') or '') for h in CITY_LEVEL_HOSTS))
        stats['approx'] += c['approx']
    return out, stats
