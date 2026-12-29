// node --test tests/windy-worker.test.mjs   (no network, no Cloudflare)
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// loaded as text because the repository has no package.json to mark it as a module
const src = readFileSync(new URL('../proxy/windy-worker.js', import.meta.url), 'utf8');
const { default: worker, WindyCache } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

const SITE = 'https://office212.github.io';
const KEY = 'test-key-value';
const WEBCAM = {
  title: 'Beach', location: { latitude: 32, longitude: 34.7, country_code: 'IL', city: 'Tel Aviv' },
  images: { current: { preview: 'https://img.example/1.jpg' } }, urls: { detail: 'https://windy.com/webcams/1' }
};

function setup(upstream = () => Response.json({ webcams: [WEBCAM] }), max = 1000) {
  const calls = [], ips = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return upstream(); };
  const env = { WINDY_API_KEY: KEY };
  const data = new Map();
  const cache = new WindyCache({ storage: { get: async k => data.get(k), put: async (k, v) => { data.set(k, v); } } }, env);
  env.WINDY_CACHE = { idFromName: n => n, get: () => ({ fetch: u => cache.fetch(new Request(u)) }) };
  env.IP_LIMIT = { limit: async ({ key }) => { ips.push(key); return { success: ips.filter(k => k === key).length <= max }; } };
  const ask = (query = '?countries=IL', headers = { origin: SITE }, init = {}) =>
    worker.fetch(new Request('https://proxy.example/' + query, { headers: { 'cf-connecting-ip': '203.0.113.5', ...headers }, ...init }), env);
  return { ask, calls, env, ips };
}

test('site and app are answered', async () => {
  const { ask } = setup();
  const res = await ask();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  assert.equal((await res.json()).cameras[0].name, 'Beach');
  assert.equal((await ask('?countries=IL', { 'x-lgc-app': 'com.noetuc.liveglobecameras' })).status, 200);
});

test('everyone else is refused before anything is spent', async () => {
  const { ask, calls, ips } = setup();
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: SITE + '.evil.example' },
    { origin: 'http://office212.github.io' }, { 'x-lgc-app': 'other' },
    { origin: 'https://evil.example', 'x-lgc-app': 'com.noetuc.liveglobecameras' }]) {
    const res = await ask('?countries=IL', headers);
    assert.equal(res.status, 403);
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
  }
  assert.deepEqual([calls.length, ips.length], [0, 0]);
});

test('only listed countries, one at a time', async () => {
  const { ask, calls } = setup();
  for (const q of ['', '?countries=', '?countries=US', '?countries=IL,US', '?countries=il', '?countries=__proto__'])
    assert.equal((await ask(q)).status, 400, q);
  assert.equal((await ask('?countries=IL', undefined, { method: 'POST' })).status, 405);
  assert.equal((await ask('other?countries=IL')).status, 404);
  assert.equal(calls.length, 0);
});

test('Windy is asked once per 10 minutes, even for a burst', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 });
  try {
    const { ask, calls } = setup();
    await Promise.all(Array.from({ length: 50 }, () => ask()));
    // extra parameters must not get around the cache
    await ask('?countries=IL&x=1');
    assert.equal(calls.length, 1);
    mock.timers.tick(9 * 60000);
    assert.equal((await ask()).headers.get('cache-control'), 'private, max-age=60');
    assert.equal(calls.length, 1);
    mock.timers.tick(60000);
    await ask();
    assert.equal(calls.length, 2);
  } finally { mock.timers.reset(); }
});

test('failures are cached too, and give nothing away', async () => {
  for (const upstream of [() => new Response('bad ' + KEY, { status: 401 }), () => { throw new Error(KEY); },
    () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }), () => new Response('not json')]) {
    const { ask, calls } = setup(upstream);
    const res = await ask();
    assert.equal(res.status, 502);
    assert.ok(!(await res.text()).includes(KEY));
    await ask();
    assert.equal(calls.length, 1);
  }
});

test('the key goes to Windy only, in a header', async () => {
  const { ask, calls } = setup();
  const res = await ask();
  assert.ok(!(await res.text() + JSON.stringify([...res.headers])).includes(KEY));
  assert.equal(new URL(calls[0].url).host, 'api.windy.com');
  assert.ok(!calls[0].url.includes(KEY));
  assert.equal(calls[0].init.headers['x-windy-api-key'], KEY);
  assert.equal(calls[0].init.redirect, 'manual');
});

test('rate limit per address, IPv6 per /64', async () => {
  const { ask, ips } = setup(undefined, 2);
  const from = ip => ask('?countries=IL', { origin: SITE, 'cf-connecting-ip': ip });
  assert.deepEqual([(await from('198.51.100.1')).status, (await from('198.51.100.1')).status, (await from('198.51.100.1')).status], [200, 200, 429]);
  assert.equal((await from('198.51.100.2')).status, 200);
  await from('2001:db8:0:1::5'); await from('2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd'); await from('2001:db8::1');
  assert.deepEqual(ips.slice(-3), ['2001:db8:0:1', '2001:db8:0:1', '2001:db8:0:0']);
});

test('a missing binding closes the proxy', async () => {
  for (const name of ['WINDY_API_KEY', 'IP_LIMIT', 'WINDY_CACHE']) {
    const { ask, env, calls } = setup();
    delete env[name];
    assert.equal((await ask()).status, 503);
    assert.equal(calls.length, 0);
  }
});
