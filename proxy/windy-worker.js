/* Windy Webcams proxy (Cloudflare Worker), for this project's site and app only.
 *
 * Why a proxy: no open dataset with a clear license has live cameras in Israel
 * (see sources.md). Windy does, but its terms forbid publishing the key, giving
 * third parties access to the API, and redistributing its data. So the key
 * stays here as a Worker secret and this file does one thing: it returns the
 * cameras of a few countries, to our own clients.
 *
 * What protects the quota, strongest first:
 *   1. Fixed country list and a 10 minute cache in one Durable Object that is
 *      shared by the whole world. However many requests arrive, Windy sees at
 *      most one per country per 10 minutes (one per 5 minutes while failing).
 *   2. Rate limit per IP address.
 *   3. Only our site's Origin or the app's header is answered. Both can be
 *      forged outside a browser, so this stops other sites, not a script.
 * If a binding is missing the Worker refuses to work instead of running open.
 *
 * Deploy, only with the owner's approval: see proxy/wrangler.toml.
 *
 * Credit required by Windy, shown on the camera card and in About:
 * "Webcams provided by windy.com, add a webcam"; each camera links to its page.
 */
const ATTRIBUTION = 'Webcams provided by windy.com, add a webcam';
const SITE_ORIGIN = 'https://office212.github.io';
const APP_HEADER = 'x-lgc-app';
const APP_ID = 'com.noetuc.liveglobecameras';
// Israel, plus familiar countries the open data has no cameras for.
// Keep in step with js/app.js and MainActivity.java (tests/test_project.py checks).
const COUNTRIES = ['IL', 'GR', 'IN', 'TR', 'MX', 'AR', 'NL', 'KR'];
const CACHE_MS = 10 * 60 * 1000;
const ERROR_CACHE_MS = 5 * 60 * 1000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const fromSite = origin === SITE_ORIGIN;
    const fromApp = origin === null && request.headers.get(APP_HEADER) === APP_ID;
    if (!fromSite && !fromApp) return json({ error: 'forbidden' }, 403);
    if (request.method !== 'GET') return json({ error: 'GET only' }, 405, { allow: 'GET' });
    if (url.pathname !== '/') return json({ error: 'not found' }, 404);
    if (!env.WINDY_API_KEY || !env.IP_LIMIT || !env.WINDY_CACHE) return json({ error: 'not configured' }, 503);

    const { success } = await env.IP_LIMIT.limit({ key: ipKey(request.headers.get('cf-connecting-ip')) });
    if (!success) return json({ error: 'too many requests' }, 429, { 'retry-after': '60' });

    const country = url.searchParams.get('countries');
    if (!COUNTRIES.includes(country)) return json({ error: 'country not allowed' }, 400);

    const cache = env.WINDY_CACHE.get(env.WINDY_CACHE.idFromName('windy'));
    const entry = await (await cache.fetch('https://cache/' + country)).json();
    if (!entry.cameras) return json({ error: 'windy unavailable' }, 502);
    // the browser may keep it only until our copy expires, so nothing is ever older than 10 minutes
    const maxAge = Math.max(0, Math.floor((entry.expires - Date.now()) / 1000));
    return json({ attribution: ATTRIBUTION, cameras: entry.cameras }, 200, { 'cache-control': 'private, max-age=' + maxAge });
  }
};

/** One instance for the whole world: the only code that talks to Windy. */
export class WindyCache {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
    this.pending = new Map();
  }
  async fetch(request) {
    const country = new URL(request.url).pathname.slice(1);
    // requests that arrive together share one lookup
    if (!this.pending.has(country)) {
      this.pending.set(country, this.lookup(country).finally(() => this.pending.delete(country)));
    }
    return Response.json(await this.pending.get(country));
  }
  async lookup(country) {
    const saved = await this.storage.get(country);
    if (saved && saved.expires > Date.now()) return saved;
    let cameras = null;
    try { cameras = await askWindy(country, this.env.WINDY_API_KEY); }
    catch (e) { console.warn('windy failed for ' + country); /* never log the error: it may quote the request */ }
    const entry = { cameras, expires: Date.now() + (cameras ? CACHE_MS : ERROR_CACHE_MS) };
    await this.storage.put(country, entry);
    return entry;
  }
}

async function askWindy(country, key) {
  const res = await fetch('https://api.windy.com/webcams/api/v3/webcams?' + new URLSearchParams({
    limit: '50', offset: '0', countries: country, include: 'location,images,urls', lang: 'en'
  }), {
    headers: { 'x-windy-api-key': key, accept: 'application/json' },
    redirect: 'manual', // never carry the key to another host
    signal: AbortSignal.timeout(10000)
  });
  if (res.status !== 200) throw new Error('status');
  const data = await res.json();
  return (data.webcams || []).filter(w => w.location && w.location.latitude != null).map(w => ({
    name: w.title || 'Windy webcam',
    lat: w.location.latitude, lng: w.location.longitude,
    country: w.location.country_code || country,
    city: w.location.city || '', region: w.location.region || '',
    source: 'windy', imageUrl: (w.images && w.images.current && (w.images.current.preview || w.images.current.thumbnail)) || '',
    streamUrl: '', type: 'scenic', refreshSec: 300,
    pageUrl: (w.urls && w.urls.detail) || 'https://www.windy.com/webcams'
  }));
}

/** One home connection owns a whole IPv6 /64, so count it as one address. */
function ipKey(ip) {
  if (!ip || !ip.includes(':')) return ip || 'unknown';
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': SITE_ORIGIN,
      'vary': 'Origin',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers
    }
  });
}
