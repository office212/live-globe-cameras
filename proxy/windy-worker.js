/* Windy Webcams runtime proxy (Cloudflare Worker).
 *
 * Why a proxy: the Windy free tier forbids redistributing API data and
 * its image URLs expire after about 10 minutes, so Windy cameras must
 * be fetched fresh on each page/app load, never baked into the static
 * dataset. The API key stays here as a Worker secret (WINDY_API_KEY),
 * never in the browser or the repo.
 *
 * Deploy (one time, free Cloudflare account):
 *   npx wrangler deploy proxy/windy-worker.js --name live-globe-cameras-windy
 *   npx wrangler secret put WINDY_API_KEY
 * Redeploy with the first command after changing this file; the secret stays.
 * Then set WINDY_PROXY_URL in js/app.js to the worker URL.
 *
 * Credit required by Windy terms, shown in the app card and About:
 * "Webcams provided by windy.com, add a webcam", each image links to
 * its Windy detail page.
 */
const ATTRIBUTION = 'Webcams provided by windy.com, add a webcam';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const countries = (url.searchParams.get('countries') || 'IL').toUpperCase();
    // One country per request, so at most ~250 distinct upstream calls per cache window.
    if (!/^[A-Z]{2}$/.test(countries)) return json({ error: 'one ISO country code expected' }, 400);
    if (!env.WINDY_API_KEY) return json({ error: 'key not configured' }, 500);

    const api = 'https://api.windy.com/webcams/api/v3/webcams?' + new URLSearchParams({
      limit: '50', offset: '0', countries,
      include: 'location,images,urls,categories,player', lang: 'en'
    });
    const res = await fetch(api, {
      headers: { 'x-windy-api-key': env.WINDY_API_KEY, Accept: 'application/json' },
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 300, '400-599': 0 } }
    });
    if (!res.ok) return json({ error: 'windy upstream ' + res.status }, 502);
    const data = await res.json();
    const cameras = (data.webcams || []).filter(w => w.location && w.location.latitude != null).map(w => ({
      name: w.title || 'Windy webcam',
      lat: w.location.latitude, lng: w.location.longitude,
      country: w.location.country_code || countries,
      city: w.location.city || '', region: w.location.region || '',
      source: 'windy', imageUrl: (w.images && w.images.current && (w.images.current.preview || w.images.current.thumbnail)) || '',
      streamUrl: '', type: 'scenic', refreshSec: 300,
      pageUrl: (w.urls && w.urls.detail) || 'https://www.windy.com/webcams'
    }));
    return json({ attribution: ATTRIBUTION, cameras }, 200);
  }
};

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=300'
    }
  });
}
