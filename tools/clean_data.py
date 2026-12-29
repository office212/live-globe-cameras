#!/usr/bin/env python3
"""Apply tools/cleaning.py to the published chunks, without data/raw/.

    python3 tools/clean_data.py
"""
import json
import sys
from collections import Counter

from build_data import OUT, from_tuple, write_chunks
from cleaning import clean


def main():
    index = json.loads((OUT / 'index.json').read_text(encoding='utf-8'))
    cams = [from_tuple(t) for name in index['chunks']
            for t in json.loads((OUT / name).read_text(encoding='utf-8'))]
    cams, stats = clean(cams)
    per_source = Counter(c['source'] for c in cams)
    per_country = Counter(c['country'] for c in cams if c['country'])
    for src, meta in index['sources'].items():
        meta['count'] = per_source[src]
    index.update(
        total=len(cams), countries=len(per_country),
        withImage=sum(1 for c in cams if c['imageUrl']),
        withStream=sum(1 for c in cams if c['streamUrl']),
        topCountries=per_country.most_common(30),
        chunks=write_chunks(cams))
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
    print(stats, 'total', len(cams))
    return 0


if __name__ == '__main__':
    sys.exit(main())
