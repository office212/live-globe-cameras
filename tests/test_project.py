"""Fast offline checks: python3 -m unittest discover -s tests"""
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import check_health  # noqa: E402
import cleaning  # noqa: E402


def cam(name, lat, lng, url, city=''):
    return dict(name=name, lat=lat, lng=lng, city=city, imageUrl=url, streamUrl='')


class Site(unittest.TestCase):
    def test_offline_shell_files_exist(self):
        # one missing file makes the whole service worker fail to install
        shell = re.search(r'const SHELL = \[(.*?)\];', (ROOT / 'sw.js').read_text(encoding='utf-8'), re.S).group(1)
        files = re.findall(r"'([^']+)'", shell)
        self.assertEqual([f for f in files if not (ROOT / f).exists()], [])
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        self.assertEqual([f for f in re.findall(r'<script src="([^"]+)"', html) if f not in files], [])

    def test_readme_images_exist(self):
        md = (ROOT / 'README.md').read_text(encoding='utf-8')
        self.assertEqual([f for f in re.findall(r'<img src="([^":]+)"', md) if not (ROOT / f).exists()], [])

    def test_camera_data(self):
        data = ROOT / 'data' / 'cameras'
        index = json.loads((data / 'index.json').read_text(encoding='utf-8'))
        rows = [t for n in index['chunks'] for t in json.loads((data / n).read_text(encoding='utf-8'))]
        self.assertEqual(len(rows), index['total'])
        self.assertEqual(sum(s['count'] for s in index['sources'].values()), index['total'])
        self.assertIn(f"{index['total']:,}", (ROOT / 'README.md').read_text(encoding='utf-8'))
        for t in rows:
            self.assertTrue(t[6] or t[7])
            self.assertTrue(all(u.startswith('https://') for u in t[6:8] if u))
            self.assertNotRegex(t[0] + t[4], r'&#?\w+;')


class Windy(unittest.TestCase):
    WORKER = (ROOT / 'proxy' / 'windy-worker.js').read_text(encoding='utf-8')
    APP = (ROOT / 'android/app/src/main/java/com/noetuc/liveglobecameras/MainActivity.java').read_text(encoding='utf-8')

    def test_same_country_list_everywhere(self):
        def codes(text, start):
            return re.findall(r'[A-Z]{2}(?=["\'])', text[text.index(start):].split(';')[0])
        worker = codes(self.WORKER, 'const COUNTRIES')
        self.assertIn('IL', worker)
        self.assertEqual(codes((ROOT / 'js/app.js').read_text(encoding='utf-8'), 'const WINDY_COUNTRIES'), worker)
        self.assertEqual(codes(self.APP, 'List<String> WINDY_COUNTRIES'), worker)

    def test_app_identifies_itself(self):
        app_id = re.search(r"APP_ID = '([^']+)'", self.WORKER).group(1)
        self.assertIn(f'APP_ID = "{app_id}"', self.APP)
        self.assertIn('"X-LGC-App"', self.APP)

    def test_only_the_worker_talks_to_windy_with_the_key(self):
        for f in ('js/app.js', 'index.html', 'sw.js'):
            self.assertNotIn('api-key', (ROOT / f).read_text(encoding='utf-8'))
        self.assertNotIn('api-key', self.APP)
        config = (ROOT / 'proxy/wrangler.toml').read_text(encoding='utf-8')
        self.assertNotRegex(config, r'WINDY_API_KEY\s*=')


class Health(unittest.TestCase):
    def test_key_matches_site(self):
        src = (ROOT / 'js' / 'app.js').read_text(encoding='utf-8')
        fn = re.search(r'function hashKey\(str\) \{.*?\n\}', src, re.S).group(0)
        urls = ['https://a.example/1.jpg', 'https://b.example/x?y=1&z=שלום', '']
        out = subprocess.run(['node', '-e', fn + f';console.log(JSON.stringify({json.dumps(urls)}.map(hashKey)))'],
                             capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(out), [check_health.cam_key(u) for u in urls])

    def test_strikes(self):
        fails = {}
        for _ in range(5):
            fails = check_health.update(fails, {'a': 'bad', 'b': 'unknown'})
        self.assertEqual(fails, {'a': check_health.STRIKES})
        self.assertEqual(check_health.update(fails, {'a': 'unknown'}), fails)
        self.assertEqual(check_health.update(fails, {'a': 'ok'}), {})

    def test_only_clear_answers_count(self):
        c = check_health.classify
        self.assertEqual(c(404, '', b''), 'bad')
        self.assertEqual(c(200, 'text/html', b'<html>'), 'bad')
        self.assertEqual(c(200, 'image/jpeg', b'\xff\xd8'), 'ok')
        self.assertEqual(c(200, 'application/vnd.apple.mpegurl', b'#EXTM3U'), 'ok')
        for status in (401, 403, 429, 500, 503):
            self.assertEqual(c(status, '', b''), 'unknown')


class Cleaning(unittest.TestCase):
    def test_text(self):
        self.assertEqual(cleaning.text('WYO 24 &#x2F; WYO 110'), 'WYO 24 / WYO 110')
        self.assertEqual(cleaning.city('&#X2F; Wyo 110 Junction'), '')
        self.assertEqual(cleaning.city("Johnnie Lee&#39;S Corner"), "Johnnie Lee's Corner")

    def test_relocates_only_with_evidence(self):
        live = cam('US 26 Kinnear - West', 42.5, -107.5, 'https://wyoroad.info/a')
        lost = cam('US 1 Nowhere - West', 42.5, -107.5, 'https://wyoroad.info/b')
        dead_twin = cam('US 26 Kinnear - West', 43.1, -108.6, 'https://webcams.wyoroad.info/c.jpg')
        out, stats = cleaning.clean([live, lost, dead_twin])
        self.assertEqual(out, [live, lost])
        self.assertEqual((live['lat'], live['lng'], live['approx']), (43.1, -108.6, 0))
        self.assertEqual((lost['lat'], lost['approx']), (42.5, 1))
        self.assertEqual((stats['relocated'], stats['duplicates']), (1, 1))


if __name__ == '__main__':
    unittest.main()
