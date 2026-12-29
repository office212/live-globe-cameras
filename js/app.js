/* גלובוס חי, מצלמות — public cameras on one globe. Hebrew RTL first.
   Cameras only: radio/TV live in the original live-globe. */
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('he-IL');
/* Windy cameras are fetched fresh at runtime through a proxy that holds
   the API key (free-tier image URLs expire in ~10 minutes and must not
   be redistributed in static data). Empty = proxy not deployed yet. */
const WINDY_PROXY_URL = 'https://live-globe-cameras-windy.ccdesign-nys.workers.dev';
// the only countries the proxy answers for, see proxy/windy-worker.js
const WINDY_COUNTRIES = ['IL', 'GR', 'IN', 'TR', 'MX', 'AR', 'NL', 'KR'];

const state = {
  countries: [], byCode: new Map(), country: 'IL',
  cameras: [], camIndex: null, camByCountry: new Map(), sources: {},
  favorites: JSON.parse(localStorage.getItem('lgc-favorites') || '[]'),
  recent: JSON.parse(localStorage.getItem('lgc-recent') || '[]'),
  camTimer: null, dead: new Set(), byKey: null, windy: new Map(), windyLimited: false,
  mix: null, view: null, wall: []
};
const POPULAR = ['IL', 'US', 'GB', 'FR', 'DE', 'IT', 'ES', 'GR', 'JP', 'BR', 'IN', 'CA', 'AU', 'TR', 'MX', 'AR', 'NL', 'KR'];
const TYPE_HE = { traffic: 'תנועה', weather: 'מזג אוויר', scenic: 'נוף', port: 'נמל', airport: 'שדה תעופה', city: 'עיר', beach: 'חוף', mountain: 'הרים', other: 'מצלמה' };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 3400);
}
function saveLists() {
  localStorage.setItem('lgc-favorites', JSON.stringify(state.favorites.slice(0, 200)));
  localStorage.setItem('lgc-recent', JSON.stringify(state.recent.slice(0, 60)));
}
function isFav(id) { return state.favorites.some(f => f.id === id); }
function toggleFav(item) {
  if (isFav(item.id)) state.favorites = state.favorites.filter(f => f.id !== item.id);
  else state.favorites.unshift(item);
  saveLists();
  toast(isFav(item.id) ? 'נוסף למועדפים ⭐' : 'הוסר מהמועדפים');
  renderRows();
}
function pushRecent(item) {
  state.recent = [item, ...state.recent.filter(r => r.id !== item.id)].slice(0, 60);
  saveLists();
}
function countryName(code) {
  const c = state.byCode.get(code);
  return c ? c.nameHe : code;
}

/* Stable id for links and data/health.json: cyrb53 of the media URL, base 36.
   Must match cam_key() in tools/check_health.py and camKey() on Android. */
function hashKey(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
function camKey(cam) {
  return hashKey(cam.source === 'windy' ? cam.pageUrl : (cam.imageUrl || cam.streamUrl));
}
function usable(cam) { return !!(cam.imageUrl || cam.streamUrl); }

/* ---------- data loading ---------- */
async function loadCountries() {
  try {
    state.countries = await (await fetch('data/countries.json')).json();
  } catch (e) {
    state.countries = [{ code: 'IL', nameHe: 'ישראל', nameEn: 'Israel', lat: 31.05, lng: 34.85, flag: '🇮🇱' }];
  }
  state.byCode = new Map(state.countries.map(c => [c.code, c]));
}
async function loadHealth() {
  try {
    const h = await (await fetch('data/health.json')).json();
    state.dead = new Set(Object.keys(h.fails || {}).filter(k => h.fails[k] >= (h.strikes || 3)));
  } catch (e) { /* optional file: without it every camera counts as alive */ }
}
function addCameras(cams) {
  for (const cam of cams) {
    state.cameras.push(cam);
    if (!state.camByCountry.has(cam.country)) state.camByCountry.set(cam.country, []);
    state.camByCountry.get(cam.country).push(cam);
  }
  state.byKey = null;
}
function byKey(key) {
  if (!state.byKey) state.byKey = new Map(state.cameras.map(c => [camKey(c), c]));
  return state.byKey.get(key);
}
/* Saved cameras hold a copy of the data. Point them at the current record, so
   fixed names, locations and image links reach favorites too. */
function relinkSaved() {
  const relink = f => {
    const cam = f.cam && byKey(camKey(f.cam));
    return cam ? camItem(cam) : f;
  };
  state.favorites = state.favorites.map(relink);
  state.recent = state.recent.map(relink);
  saveLists();
}
async function loadCameras() {
  try {
    const health = loadHealth();
    const idx = await (await fetch('data/cameras/index.json')).json();
    state.camIndex = idx; state.sources = idx.sources || {};
    const chunks = await Promise.all(idx.chunks.map(async name => {
      try { return await (await fetch('data/cameras/' + name)).json(); } catch (e) { return []; }
    }));
    const all = [];
    for (const chunk of chunks) for (const t of chunk) {
      all.push({
        name: t[0], lat: t[1], lng: t[2], country: t[3], city: t[4], source: t[5],
        imageUrl: t[6] || '', streamUrl: t[7] || '', type: t[8] || 'other',
        refreshSec: t[9] || 60, pageUrl: t[10] || '', region: t[11] || '', approx: !!t[12]
      });
    }
    if (!all.length) throw new Error('no camera data');
    await health;
    if (state.dead.size) for (const cam of all) cam.dead = state.dead.has(camKey(cam));
    addCameras(all);
    relinkSaved();
    renderCountryChips();
    Globe.setCameras(state.cameras);
    updateLegend(); updateInfoCard(); renderRows();
    loadWindy('IL'); loadWindy(state.country);
    openFromHash();
  } catch (e) {
    console.warn('cameras failed', e);
    $('#globeLegend').textContent = 'מצלמות: לא נטענו';
  }
}
/* One request per country, when it is first needed. An older proxy serves only
   Israel and answers 400 for the rest; then we stop asking. */
function loadWindy(code) {
  if (!WINDY_PROXY_URL || !WINDY_COUNTRIES.includes(code) || !state.cameras.length) return Promise.resolve();
  if (state.windy.has(code)) return state.windy.get(code);
  if (state.windyLimited && code !== 'IL') return Promise.resolve();
  const job = fetchWindy(code).catch(e => { console.warn('windy proxy failed', e); state.windy.delete(code); });
  state.windy.set(code, job);
  return job;
}
async function fetchWindy(code) {
  const res = await fetch(WINDY_PROXY_URL + '?countries=' + code);
  if (res.status === 400) { state.windyLimited = true; return; }
  if (!res.ok) throw new Error('status ' + res.status);
  const cams = ((await res.json()).cameras || []).filter(c => c.imageUrl);
  if (!cams.length) return;
  addCameras(cams);
  const count = cams.length + (state.sources.windy ? state.sources.windy.count : 0);
  state.sources.windy = { label: 'Windy Webcams', license: 'Webcams provided by windy.com, add a webcam', count };
  relinkSaved();
  Globe.setCameras(state.cameras);
  updateLegend(); updateInfoCard(); renderCountryChips(); renderRows();
}
function updateLegend() {
  const n = state.cameras.length;
  $('#globeLegend').innerHTML = n
    ? `<span class="dot" style="background:var(--cam)"></span>${fmt(n)} מצלמות ציבוריות · <span class="dot" style="background:var(--accent)"></span>מדינות`
    : '';
}

/* ---------- cards & rows ---------- */
function favBtn(item) {
  return `<button class="fav-btn ${isFav(item.id) ? 'is-fav' : ''}" data-fav="${esc(item.id)}" aria-label="מועדף">${isFav(item.id) ? '★' : '☆'}</button>`;
}
function camId(cam) { return 'cam:' + cam.source + ':' + cam.lat.toFixed(4) + ',' + cam.lng.toFixed(4) + ':' + cam.name; }
function camItem(cam) {
  return {
    kind: 'camera', id: camId(cam), title: cam.name,
    sub: [cam.city, countryName(cam.country)].filter(Boolean).join(' · '),
    img: cam.imageUrl, stream: cam.streamUrl, country: cam.country, cam
  };
}
function camCard(cam) {
  const item = camItem(cam);
  const thumb = cam.imageUrl
    ? `<img src="${esc(cam.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=fallback>📷</span>'">`
    : '<span class="fallback">📷</span>';
  return `<div class="card cam" data-cam="${esc(item.id)}" role="button" tabindex="0">
    <div class="thumb">${thumb}<span class="live-badge cam-badge ${cam.streamUrl ? 'playing' : 'still'}">${cam.streamUrl ? '● וידאו חי' : 'תמונה מתרעננת'}</span>${favBtn(item)}</div>
    <h3>${esc(cam.name)}</h3><p>${esc(item.sub)}</p></div>`;
}
function rowHtml(id, title, sub, inner, moreLabel) {
  return `<section class="row" id="row-${id}">
    <div class="row-head"><h2>${esc(title)}</h2><span class="row-sub">${esc(sub || '')}</span>
    ${moreLabel ? `<button class="row-more" data-more="${id}">${esc(moreLabel)} ‹</button>` : ''}</div>
    <div class="row-scroll">${inner}</div></section>`;
}
function skeletons(n, wide) { return Array.from({ length: n }, () => `<div class="skeleton${wide ? ' wide' : ''}"></div>`).join(''); }
function emptyRow(msg) { return `<p class="row-empty">${esc(msg)}</p>`; }

const itemRegistry = new Map();
function register(items) { for (const it of items) itemRegistry.set(it.id, it); return items; }

/* Random picks that rotate between countries, so one big source does not fill
   the row. Kept until the data or the country changes. */
function spread(cams, n) {
  const groups = new Map();
  for (const c of cams) { if (!groups.has(c.country)) groups.set(c.country, []); groups.get(c.country).push(c); }
  const lists = shuffle([...groups.values()]);
  const out = [];
  while (out.length < n && lists.length) {
    for (let i = lists.length - 1; i >= 0 && out.length < n; i--) {
      const l = lists[i];
      out.push(l.splice(Math.floor(Math.random() * l.length), 1)[0]);
      if (!l.length) lists.splice(i, 1);
    }
  }
  return out;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function worldMix(code) {
  const tag = code + ':' + state.cameras.length;
  if (!state.mix || state.mix.tag !== tag) {
    const pool = state.cameras.filter(c => c.imageUrl && !c.dead && c.country !== code);
    state.mix = {
      tag,
      scenic: spread(pool.filter(c => c.type !== 'traffic'), 24),
      world: spread(pool.filter(c => c.type === 'traffic'), 24)
    };
  }
  return state.mix;
}
function renderRows() {
  const code = state.country, name = countryName(code);
  const rows = [];
  const camsHere = state.camByCountry.get(code) || [];
  const shown = CamPlayer.rank(camsHere.filter(c => c.imageUrl || c.streamUrl)).slice(0, 24);
  rows.push(rowHtml('cams', `מצלמות מ${name}`, camsHere.length ? `${fmt(camsHere.length)} מצלמות ציבוריות` : '',
    shown.length ? shown.map(camCard).join('') : emptyRow(state.cameras.length ? `אין מצלמות ציבוריות מ${name} במאגר עדיין. נסו מדינה אחרת, למשל ארצות הברית או ספרד.` : 'המצלמות נטענות…'),
    camsHere.length > 24 ? 'כל המצלמות' : ''));
  const mix = worldMix(code);
  if (mix.scenic.length) rows.push(rowHtml('camsscenic', 'נופים, נמלים ושדות תעופה', 'לא רק כבישים', mix.scenic.map(camCard).join('')));
  if (mix.world.length) rows.push(rowHtml('camsworld', 'מצלמות מהעולם', 'ממדינות שונות', mix.world.map(camCard).join(''), 'חיפוש מצלמות'));
  const favCams = state.favorites.filter(f => f.kind === 'camera');
  if (favCams.length) rows.push(rowHtml('favs', '⭐ המצלמות המועדפות שלי', '', favCams.slice(0, 24).map(favCard).join(''), favCams.length > 1 ? 'קיר מצלמות' : ''));
  $('#rows').innerHTML = rows.join('');
  bindCards();
}

function favCard(f) {
  return f.cam ? camCard(f.cam) : '';
}

function bindCards() {
  $$('#rows [data-cam], #sheet-body [data-cam]').forEach(el => {
    el.onclick = e => {
      if (e.target.closest('[data-fav]')) return;
      const cam = findCamById(el.dataset.cam);
      if (!cam) return;
      // next/previous walk through the list the camera was opened from
      const box = el.closest('.row-scroll, #camGrid, #searchOut, .cam-list');
      const list = box ? [...box.querySelectorAll('[data-cam]')].map(x => findCamById(x.dataset.cam)).filter(Boolean) : null;
      openCamera(cam, { list });
    };
  });
  $$('[data-fav]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const id = el.dataset.fav;
      let item = itemRegistry.get(id) || state.favorites.find(x => x.id === id);
      if (!item && id.startsWith('cam:')) { const cam = findCamById(id); if (cam) item = camItem(cam); }
      if (item) toggleFav(serializeFav(item));
    };
  });
  $$('[data-more]').forEach(el => el.onclick = () => {
    if (el.dataset.more === 'cams') openCameraBrowser(state.country);
    if (el.dataset.more === 'camsworld') openCameraBrowser('');
    if (el.dataset.more === 'favs') openWall();
  });
}
function serializeFav(item) {
  const { raw, ...rest } = item;
  return rest;
}
function findCamById(id) {
  const live = state.cameras.find(c => camId(c) === id);
  if (live) return live;
  const saved = [...state.favorites, ...state.recent].find(x => x.id === id);
  return saved && saved.cam;
}

/* ---------- country / hero ---------- */
function selectCountry(code, fly = true) {
  const c = state.byCode.get(code);
  if (!c) return;
  state.country = code;
  $('#countryName').textContent = c.nameHe;
  document.title = `גלובוס חי – ${c.nameHe}`;
  const tc = $('#topCountry'); tc.hidden = false; tc.textContent = c.nameHe;
  Globe.setSelected(code);
  if (fly) Globe.flyTo(c.lat, c.lng, code === 'IL' ? 1.12 : 1.02);
  $$('#countryChips .pill').forEach(p => p.classList.toggle('is-on', p.dataset.code === code));
  updateInfoCard();
  renderRows();
  loadWindy(code);
}
function updateInfoCard() {
  const c = state.byCode.get(state.country);
  if (!c) return;
  const cams = (state.camByCountry.get(c.code) || []).length;
  let timeStr = '', tzNote = '';
  if (c.timezone) {
    try {
      timeStr = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: c.timezone }).format(new Date());
      tzNote = `השעה עכשיו ב${c.nameHe}`;
    } catch (e) { /* ignore */ }
  }
  $('#infoCard').innerHTML = `
    ${timeStr ? `<div class="info-clock">${timeStr}</div><div class="info-sub">${esc(tzNote)}</div>` : ''}
    <div class="info-grid">
      ${c.regionHe ? `<div><small>יבשת</small><strong>${esc(c.regionHe)}</strong></div>` : ''}
      ${c.capitalHe ? `<div><small>בירה</small><strong>${esc(c.capitalHe)}</strong></div>` : ''}
      ${c.languagesHe ? `<div><small>שפות</small><strong>${esc(c.languagesHe)}</strong></div>` : ''}
      ${c.currencyHe ? `<div><small>מטבע</small><strong>${esc(c.currencyHe)}</strong></div>` : ''}
    </div>
    <div class="counts-row">
      <span class="count-chip cam">📷 <b>${fmt(cams)}</b> מצלמות ציבוריות</span>
    </div>`;
}
function renderCountryChips() {
  // only countries that have cameras; before the data arrives, the familiar list
  const has = c => (state.camByCountry.get(c) || []).length > 0;
  let codes = POPULAR;
  if (state.cameras.length) {
    const bySize = [...state.camByCountry.keys()].sort((a, b) => state.camByCountry.get(b).length - state.camByCountry.get(a).length);
    codes = [...new Set(['IL', ...POPULAR.filter(has), ...bySize])].slice(0, 18);
  }
  $('#countryChips').innerHTML = '<button class="pill tool" id="chipNear">📍 מצלמות לידי</button><button class="pill tool" id="chipWall">▦ קיר מצלמות</button>' +
    codes.filter(c => state.byCode.has(c))
      .map(c => `<button class="pill${c === state.country ? ' is-on' : ''}" data-code="${c}">${esc(countryName(c).replace(/ \(.*\)$/, ''))}</button>`).join('');
  $$('#countryChips [data-code]').forEach(p => p.onclick = () => selectCountry(p.dataset.code));
  $('#chipNear').onclick = openNearMe;
  $('#chipWall').onclick = openWall;
}

/* ---------- camera sheet ---------- */
const SURPRISE_TRIES = 6;
const clock = d => d.toLocaleTimeString('he-IL');
function setUpdated(text) { const u = $('#camUpdated'); if (u) u.textContent = text; }

/* view = the open camera: { cam, list, surprise }. Callbacks compare it with
   state.view, so a slow answer never writes on a newer camera. */
function startStill(view) {
  const stage = $('#camStage'), cam = view.cam;
  if (!stage) return;
  stage.innerHTML = `<img id="camImg" alt="${esc(cam.name)}" referrerpolicy="no-referrer">
    <span class="live-badge cam-badge still stage-badge">תמונה מתרעננת</span>`;
  const img = $('#camImg');
  const every = Math.max(10, cam.refreshSec || 60);
  let loadedAt = null;
  setUpdated('טוען תמונה…');
  // The operator does not tell us when the picture was taken, only we know when we loaded it.
  img.onload = () => {
    if (state.view !== view) return;
    clearTimeout(view.timeout);
    loadedAt = new Date();
    camOk(view);
    setUpdated(`נטענה ב־${clock(loadedAt)} · נטענת שוב כל ${every} שניות. שעת הצילום תלויה במפעיל.`);
  };
  img.onerror = () => {
    if (state.view !== view) return;
    if (loadedAt) setUpdated(`הרענון האחרון נכשל. זו התמונה שנטענה ב־${clock(loadedAt)}.`);
    else camFailed(view, 'התמונה של המצלמה הזו לא עולה כרגע אצל המפעיל.');
  };
  if (view.surprise) view.timeout = setTimeout(() => { if (state.view === view && !loadedAt) img.onerror(); }, 12000);
  const stamp = () => cam.imageUrl + (cam.imageUrl.includes('?') ? '&' : '?') + '_t=' + Date.now();
  img.src = cam.imageUrl;
  clearInterval(state.camTimer);
  state.camTimer = setInterval(() => {
    // load aside and swap, so a failed refresh keeps the last good picture
    const next = new Image();
    next.referrerPolicy = 'no-referrer';
    next.onload = () => { if (state.view === view) img.src = next.src; };
    next.onerror = () => { if (state.view === view) img.onerror(); };
    next.src = stamp();
  }, every * 1000);
}
function camOk(view) {
  if (view.surprise && !view.saved) { view.saved = true; pushRecent(serializeFav(camItem(view.cam))); }
}
function camFailed(view, message) {
  if (state.view !== view) return;
  clearInterval(state.camTimer);
  clearTimeout(view.timeout);
  if (view.surprise && view.surprise < SURPRISE_TRIES) {
    toast('המצלמה לא עלתה, קופצים למצלמה אחרת…');
    surprise(view.surprise + 1);
    return;
  }
  const stage = $('#camStage');
  if (!stage) return;
  stage.innerHTML = `<div class="cam-offline"><span style="font-size:40px">📷</span>
    <p>${esc(message)}</p>
    <button class="btn-amber" id="camAnother">מצלמה חיה אחרת</button></div>`;
  setUpdated('המצלמה כבויה או חסומה כרגע. זה קורה במצלמות ציבוריות.');
  $('#camAnother').onclick = () => surprise();
}
function startVideo(view) {
  const cam = view.cam;
  setUpdated('מתחבר לזרם הווידאו מהמפעיל…');
  CamPlayer.play($('#camVideo'), cam, {
    onPlaying() {
      if (state.view !== view) return;
      const b = $('#camBadge'); if (b) { b.textContent = '● LIVE · וידאו חי'; b.classList.add('playing'); }
      const l = $('#camLoading'); if (l) l.remove();
      setUpdated('זרם וידאו חי מהמפעיל, זז עכשיו.');
      camOk(view);
    },
    onFallback() {
      if (state.view !== view) return;
      if (cam.imageUrl) { startStill(view); toast('הווידאו לא עלה, עברנו לתמונה מתרעננת.'); }
      else camFailed(view, 'הזרם של המצלמה הזו לא עולה כרגע אצל המפעיל.');
    }
  });
}
function distanceKm(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function nearest(lat, lng, n) {
  return state.cameras.filter(c => usable(c) && !c.dead)
    .map(cam => ({ cam, km: distanceKm(lat, lng, cam.lat, cam.lng) }))
    .sort((a, b) => a.km - b.km).slice(0, n);
}
function stepCamera(d) {
  const view = state.view;
  if (!view) return;
  if (!view.list || view.list.length < 2) view.list = [view.cam, ...nearest(view.cam.lat, view.cam.lng, 40).map(x => x.cam).filter(c => c !== view.cam)];
  const i = view.list.findIndex(c => camId(c) === camId(view.cam));
  openCamera(view.list[(i + d + view.list.length) % view.list.length], { list: view.list });
}
function camLink(cam) {
  return location.origin + location.pathname + camHash(cam);
}
function camHash(cam) {
  // Windy cameras are not in the static data, so the link says which country to load
  return '#cam=' + camKey(cam) + (cam.source === 'windy' ? '&windy=' + cam.country : '');
}
async function shareCamera(cam) {
  const url = camLink(cam);
  if (navigator.share) {
    try { await navigator.share({ title: cam.name, text: `${cam.name} · ${countryName(cam.country)}`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('הקישור למצלמה הועתק'); }
  catch (e) { prompt('קישור למצלמה:', url); }
}
async function openFromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const key = p.get('cam');
  if (!key) return;
  const windy = p.get('windy');
  if (windy) await loadWindy(windy);
  if (new URLSearchParams(location.hash.slice(1)).get('cam') !== key) return; // moved on meanwhile
  const cam = byKey(key);
  // the globe stays underneath, so Back closes the camera and not the site
  history.replaceState(null, '', location.pathname + location.search);
  if (!cam) { toast('המצלמה שבקישור כבר לא במאגר.'); return; }
  if (cam.country !== state.country) selectCountry(cam.country, false);
  Globe.flyTo(cam.lat, cam.lng, 2.2);
  openCamera(cam);
}
function openCamera(cam, { list = null, surprise: tries = 0 } = {}) {
  const item = camItem(cam);
  if (!tries) pushRecent(serializeFav(item));
  const srcLabel = (state.sources[cam.source] && state.sources[cam.source].label) || cam.source;
  const hasStream = !!cam.streamUrl;
  openSheet(cam.name, `
    <div class="cam-stage" id="camStage">
      ${hasStream ? '<video id="camVideo" controls playsinline muted autoplay></video><span class="live-badge cam-badge stage-badge" id="camBadge">מתחבר לזרם…</span><span class="cam-loading" id="camLoading"></span>' : ''}
    </div>
    <div class="cam-step"><button class="btn-dark" id="camPrev">→ הקודמת</button><button class="btn-dark" id="camNext">הבאה ←</button></div>
    <p class="cam-meta">
      ${esc([cam.city, cam.region, countryName(cam.country)].filter(Boolean).join(' · '))}${cam.approx ? ' · <span class="amber">מיקום משוער על המפה</span>' : ''}<br>
      סוג: ${esc(TYPE_HE[cam.type] || 'מצלמה')} · מקור: ${esc(srcLabel)}<br>
      ${cam.source === 'live-environment-streams' ? 'קרדיט: Live Environment Streams (CC BY 4.0), הזרם שייך לרשות הדרכים המפרסמת.<br>' : ''}
      ${cam.source === 'open-eagle-eye' ? 'קרדיט: Open Eagle Eye registry (MIT), נתוני מקום נגזרים מ־GeoNames (CC BY 4.0).<br>' : ''}
      ${cam.source === 'windy' ? 'Webcams provided by windy.com, <a href="https://www.windy.com/webcams" target="_blank" rel="noopener">add a webcam</a>.<br>' : ''}
      <span id="camUpdated"></span>
    </p>
    <div class="cam-actions">
      <button class="btn-amber" id="camFav">${isFav(item.id) ? '★ במועדפים' : '☆ הוספה למועדפים'}</button>
      <button class="btn-dark" id="camShare">שיתוף</button>
      <button class="btn-dark" id="camFly">הצגה על הגלובוס</button>
      ${cam.pageUrl ? `<a class="btn-dark" style="text-decoration:none" href="${esc(cam.pageUrl)}" target="_blank" rel="noopener">המקור המקורי ↗</a>` : ''}
      ${cam.imageUrl ? `<a class="btn-dark" style="text-decoration:none" href="${esc(cam.imageUrl)}" target="_blank" rel="noopener">תמונה מלאה ↗</a>` : ''}
    </div>`, camHash(cam));
  const view = state.view = { cam, list, surprise: tries };
  $('#camPrev').onclick = () => stepCamera(-1);
  $('#camNext').onclick = () => stepCamera(1);
  $('#camShare').onclick = () => shareCamera(cam);
  $('#camFav').onclick = () => { toggleFav(serializeFav(item)); $('#camFav').textContent = isFav(item.id) ? '★ במועדפים' : '☆ הוספה למועדפים'; };
  $('#camFly').onclick = () => { closeSheet(); Globe.flyTo(cam.lat, cam.lng, 3.2); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  if (hasStream) startVideo(view); else startStill(view);
}

/* ---------- near me & camera wall ---------- */
function openCameraList(title, note, items) {
  openSheet(title, `<p class="cam-meta" style="margin-top:0">${esc(note)}</p><div class="cam-list">${items.map(({ cam, km }) => {
    const it = camItem(cam);
    if (km != null) it.sub = `${km < 10 ? km.toFixed(1) : fmt(Math.round(km))} ק״מ · ${it.sub}`;
    return camListRow(it);
  }).join('')}</div>`);
}
function openNearMe() {
  if (!state.cameras.length) { toast('המצלמות עוד נטענות…'); return; }
  if (!navigator.geolocation) { toast('הדפדפן לא תומך במיקום.'); return; }
  toast('מאתר את המיקום שלכם…');
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude, longitude } = pos.coords;
    Globe.flyTo(latitude, longitude, 2.2);
    openCameraList('מצלמות לידי', 'המיקום נשאר במכשיר ולא נשלח לשום מקום.', nearest(latitude, longitude, 40));
  }, err => {
    toast(err.code === 1 ? 'בלי הרשאת מיקום אי אפשר למצוא מצלמות לידכם.' : 'לא הצלחנו לאתר את המיקום.');
  }, { timeout: 10000, maximumAge: 300000 });
}
const WALL_MAX = 9;
function openWall() {
  const cams = state.favorites.filter(f => f.cam && usable(f.cam)).slice(0, WALL_MAX).map(f => f.cam);
  if (!cams.length) {
    openSheet('קיר מצלמות', '<p class="row-empty">הקיר מציג עד 9 מצלמות מועדפות במקביל. לחצו ☆ על מצלמות כדי להוסיף אותן.</p>');
    return;
  }
  openSheet('קיר מצלמות', `<p class="cam-meta" style="margin-top:0">${fmt(cams.length)} מצלמות מהמועדפים, במקביל. לחצו על מצלמה לפתיחה.</p>
    <div class="cam-wall">${cams.map((c, i) => `<button class="wall-tile" data-wall="${i}" aria-label="${esc(c.name)}"><span class="wall-media"></span><span class="wall-name">${esc(c.name)}</span></button>`).join('')}</div>`);
  $$('[data-wall]').forEach(el => {
    const cam = cams[+el.dataset.wall], media = el.querySelector('.wall-media');
    el.onclick = () => openCamera(cam, { list: cams });
    const off = () => { media.innerHTML = '<span class="wall-off">לא עולה כרגע</span>'; };
    const still = () => {
      if (!cam.imageUrl) { off(); return; }
      media.innerHTML = '<img alt="" referrerpolicy="no-referrer">';
      const img = media.firstChild;
      let ok = false;
      img.onload = () => { ok = true; };
      img.onerror = () => { if (!ok) off(); };
      img.src = cam.imageUrl;
      const timer = setInterval(() => {
        const next = new Image();
        next.referrerPolicy = 'no-referrer';
        next.onload = () => { if (img.isConnected) img.src = next.src; };
        next.src = cam.imageUrl + (cam.imageUrl.includes('?') ? '&' : '?') + '_t=' + Date.now();
      }, Math.max(10, cam.refreshSec || 60) * 1000);
      state.wall.push(() => clearInterval(timer));
    };
    if (!cam.streamUrl) { still(); return; }
    media.innerHTML = '<video muted playsinline autoplay></video>';
    const handle = CamPlayer.play(media.firstChild, cam, { shared: true, onFallback: still });
    state.wall.push(() => handle.destroy());
  });
}

/* ---------- sheets ---------- */
/* Every open sheet is one history entry, so the phone's Back button closes it. */
function stopMedia() {
  clearInterval(state.camTimer);
  if (state.view) clearTimeout(state.view.timeout);
  state.view = null;
  state.wall.forEach(stop => stop());
  state.wall = [];
  if (window.CamPlayer) CamPlayer.destroy();
}
function openSheet(title, html, hash = '') {
  stopMedia();
  const url = location.pathname + location.search + hash;
  if ($('#sheet-backdrop').hidden) history.pushState({ sheet: true }, '', url);
  else history.replaceState({ sheet: true }, '', url);
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = html;
  $('#sheet-body').scrollTop = 0;
  $('#sheet-backdrop').hidden = false;
  bindCards();
}
function hideSheet() {
  if ($('#sheet-backdrop').hidden) return;
  $('#sheet-backdrop').hidden = true;
  stopMedia();
  $('#sheet-body').innerHTML = '';
  $$('.bottom-nav button').forEach(x => x.classList.toggle('is-on', x.dataset.nav === 'home'));
}
function closeSheet() {
  if ($('#sheet-backdrop').hidden) return;
  hideSheet();
  if (history.state && history.state.sheet) history.back();
}
function onPopState() {
  hideSheet();
  if (location.hash.includes('cam=') && state.cameras.length) openFromHash();
}
function openCountryPicker() {
  const sorted = [...state.countries].sort((a, b) => ((state.camByCountry.get(b.code) || []).length - (state.camByCountry.get(a.code) || []).length) || a.nameHe.localeCompare(b.nameHe, 'he'));
  openSheet('בחירת מדינה', `
    <input class="search-input" id="countryFilter" placeholder="חיפוש מדינה בעברית או באנגלית…" autocomplete="off">
    <div class="section-label">${fmt(sorted.length)} מדינות</div>
    <div class="country-grid" id="countryGrid">
      ${sorted.map(c => `<button data-code="${c.code}">${c.flag || ''} ${esc(c.nameHe)}<small>${esc(c.nameEn)}${(state.camByCountry.get(c.code) || []).length ? ' · 📷 ' + fmt(state.camByCountry.get(c.code).length) : ''}</small></button>`).join('')}
    </div>`);
  const bind = () => $$('#countryGrid button').forEach(b => b.onclick = () => { closeSheet(); selectCountry(b.dataset.code); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  bind();
  $('#countryFilter').oninput = e => {
    const q = e.target.value.trim().toLowerCase();
    $$('#countryGrid button').forEach(b => {
      const c = state.byCode.get(b.dataset.code);
      b.style.display = (!q || c.nameHe.includes(q) || c.nameEn.toLowerCase().includes(q)) ? '' : 'none';
    });
  };
  $('#countryFilter').focus();
}
function openCameraBrowser(country) {
  const types = [...new Set(state.cameras.map(c => c.type))];
  const sources = Object.keys(state.sources);
  openSheet(country ? `מצלמות מ${countryName(country)}` : 'חיפוש מצלמות', `
    <input class="search-input" id="camSearch" placeholder="חיפוש לפי עיר או שם מצלמה…" autocomplete="off">
    <div class="filter-row" style="margin-top:12px">
      <select id="camCountry"><option value="">כל המדינות</option>
        ${[...state.camByCountry.entries()].sort((a, b) => b[1].length - a[1].length)
          .map(([code, list]) => `<option value="${code}" ${code === country ? 'selected' : ''}>${esc(countryName(code))} (${fmt(list.length)})</option>`).join('')}
      </select>
      <select id="camType"><option value="">כל הסוגים</option>${types.map(t => `<option value="${t}">${esc(TYPE_HE[t] || t)}</option>`).join('')}</select>
      <select id="camSource"><option value="">כל המקורות</option>${sources.map(s => `<option value="${s}">${esc(state.sources[s].label || s)}</option>`).join('')}</select>
    </div>
    <p class="row-sub" id="camCount" style="color:var(--muted)"></p>
    <div class="cam-grid" id="camGrid" style="margin-top:12px"></div>`);
  const render = () => {
    const q = $('#camSearch').value.trim().toLowerCase();
    const cc = $('#camCountry').value, tt = $('#camType').value, ss = $('#camSource').value;
    let list = state.cameras.filter(c => c.imageUrl || c.streamUrl);
    if (cc) list = list.filter(c => c.country === cc);
    if (tt) list = list.filter(c => c.type === tt);
    if (ss) list = list.filter(c => c.source === ss);
    if (q) list = list.filter(c => (c.name + ' ' + c.city + ' ' + c.region).toLowerCase().includes(q));
    $('#camCount').textContent = `${fmt(list.length)} מצלמות עם תמונה חיה או וידאו` + (list.length > 60 ? ' · מוצגות 60 הראשונות, צמצמו בחיפוש' : '');
    $('#camGrid').innerHTML = CamPlayer.rank(list).slice(0, 60).map(camCard).join('') || emptyRow('לא נמצאו מצלמות לפי הסינון.');
    bindCards();
  };
  ['camSearch', 'camCountry', 'camType', 'camSource'].forEach(id => $('#' + id).addEventListener('input', render));
  render();
}
function openSearch() {
  openSheet('חיפוש מצלמות', `
    <input class="search-input" id="globalSearch" placeholder="מצלמה, עיר או מדינה…" autocomplete="off">
    <div id="searchOut"><p class="row-empty">נסו: London, New York, Madrid, ספרד, ארצות הברית…</p></div>`);
  const input = $('#globalSearch'); input.focus();
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const q = input.value.trim(), ql = q.toLowerCase();
      const out = $('#searchOut');
      if (q.length < 2) { out.innerHTML = ''; return; }
      const countries = state.countries.filter(c => c.nameHe.includes(q) || c.nameEn.toLowerCase().includes(ql)).slice(0, 6);
      const cams = CamPlayer.rank(state.cameras.filter(c => (c.imageUrl || c.streamUrl) && (c.name + ' ' + c.city + ' ' + c.region).toLowerCase().includes(ql))).slice(0, 20);
      const sec = (label, inner) => inner ? `<div class="section-label">${label}</div>${inner}` : '';
      out.innerHTML =
        sec('מדינות', countries.map(c => `<button class="list-row" data-country="${c.code}"><span style="font-size:26px">${c.flag || '🌍'}</span><span class="lr-meta"><strong>${esc(c.nameHe)}</strong><span>${esc(c.nameEn)}${(state.camByCountry.get(c.code) || []).length ? ' · 📷 ' + fmt(state.camByCountry.get(c.code).length) : ''}</span></span></button>`).join('')) +
        sec('מצלמות', cams.map(c => {
          const it = camItem(c);
          return `<button class="list-row" data-cam="${esc(it.id)}"><img src="${esc(c.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'"><span class="lr-meta"><strong>${esc(c.name)}</strong><span>${esc(it.sub)}</span></span><span class="lr-tag cam">${c.streamUrl ? '● וידאו' : 'תמונה'}</span></button>`;
        }).join('')) ||
        '<p class="row-empty">לא נמצא כלום. נסו שם אחר.</p>';
      $$('#searchOut [data-country]').forEach(b => b.onclick = () => { closeSheet(); selectCountry(b.dataset.country); });
      bindCards();
    }, 250);
  };
}

function camListRow(f) {
  return `<button class="list-row" data-cam="${esc(f.id)}"><img src="${esc(f.img || '')}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'"><span class="lr-meta"><strong>${esc(f.title)}</strong><span>${esc(f.sub || '')}</span></span><span class="lr-tag cam">מצלמה</span></button>`;
}

function openLibrary() {
  const favs = state.favorites.filter(f => f.kind === 'camera');
  const rec = state.recent.filter(f => f.kind === 'camera');
  openSheet('ספרייה', `
    <div class="section-label">⭐ מצלמות מועדפות (${fmt(favs.length)})</div>
    ${favs.length > 1 ? '<button class="btn-dark" id="libWall" style="margin-bottom:10px">▦ קיר מצלמות</button>' : ''}
    ${favs.length ? favs.map(camListRow).join('') : '<p class="row-empty">עוד אין מועדפים. לחצו ☆ על מצלמה.</p>'}
    <div class="section-label">אחרונות</div>
    ${rec.length ? rec.slice(0, 20).map(camListRow).join('') : '<p class="row-empty">עוד לא פתחתם מצלמה.</p>'}`);
  if ($('#libWall')) $('#libWall').onclick = openWall;
}

function openAbout() {
  const srcRows = Object.entries(state.sources)
    .sort((a, b) => (b[1].count || 0) - (a[1].count || 0))
    .map(([id, s]) => `<div class="list-row" style="cursor:default"><span class="lr-meta"><strong>${esc(s.label || id)}</strong><span>${esc(s.license || '')}</span></span><span class="lr-tag cam">${fmt(s.count)} מצלמות</span></div>`).join('');
  openSheet('אודות ומקורות', `
    <p class="cam-meta">גלובוס חי, מצלמות: מצלמות ציבוריות בשידור חי מכל העולם, על גלובוס אחד. רדיו וטלוויזיה נמצאים בגלובוס החי המקורי.
    המצלמות הן רק מצלמות שפורסמו לצפייה ציבורית על ידי המפעילים שלהן: רשויות תחבורה, ערים ומאגרי מצלמות ציבוריות פתוחים.
    אין כאן מצלמות פרטיות או לא מאובטחות.</p>
    <div class="section-label">מקורות המצלמות (${fmt(state.cameras.length)} מצלמות, ${fmt(state.camByCountry.size)} מדינות)</div>
    ${srcRows || '<p class="row-empty">המצלמות עוד נטענות…</p>'}
    <p class="cam-meta">קרדיטים: Live Environment Streams, נתונים ברישיון CC BY 4.0, הזרמים שייכים לרשויות הדרכים המפרסמות.
    Open Eagle Eye registry ברישיון MIT, נתוני מקום נגזרים מ־GeoNames ברישיון CC BY 4.0.
    OpenTrafficCamMap ברישיון MIT. התמונות והזרמים שייכים למפעילים המפרסמים אותם.
    נתוני מדינות ומפת העולם: מקורות פתוחים (ראו sources.md בריפו).
    תמונה שלא עולה כנראה כבויה זמנית אצל המפעיל.</p>`);
}

/* ---------- surprise ---------- */
/* Balanced between countries (square root of their size) and between video and
   stills, without cameras known to be dead. A camera that does not start is
   replaced by another one, see camFailed(). */
function surprise(tries = 1) {
  const live = state.cameras.filter(c => usable(c) && !c.dead && !(c.streamUrl && !c.imageUrl && CamPlayer.isBadHost(c)));
  if (!live.length) { toast('המצלמות עוד נטענות…'); return; }
  const wantVideo = Math.random() < 0.6;
  const kind = live.filter(c => !!c.streamUrl === wantVideo);
  const groups = new Map();
  for (const c of kind.length ? kind : live) { if (!groups.has(c.country)) groups.set(c.country, []); groups.get(c.country).push(c); }
  const lists = [...groups.values()];
  let r = Math.random() * lists.reduce((sum, l) => sum + Math.sqrt(l.length), 0);
  const list = lists.find(l => (r -= Math.sqrt(l.length)) <= 0) || lists[0];
  openCamera(list[Math.floor(Math.random() * list.length)], { surprise: tries });
}

/* ---------- init ---------- */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
}
/* Many sources put several cameras on one point; show them all, not just one. */
function openSpot(cam) {
  const same = state.cameras.filter(c => usable(c) && Math.abs(c.lat - cam.lat) < 0.0002 && Math.abs(c.lng - cam.lng) < 0.0002);
  if (same.length < 2) { openCamera(cam); return; }
  openCameraList(`${fmt(same.length)} מצלמות בנקודה הזו`,
    cam.approx ? 'המקור מסר רק עיר או מדינה, לכן המיקום על המפה משוער.' : [cam.city, countryName(cam.country)].filter(Boolean).join(' · '),
    CamPlayer.rank(same).slice(0, 300).map(c => ({ cam: c })));
}
async function init() {
  $('#greeting').textContent = greeting();
  await loadCountries();
  renderCountryChips();
  await Globe.init($('#globe'), {
    onPick(hit) {
      if (hit.type === 'camera') openSpot(hit.camera);
      else if (hit.type === 'cluster') { Globe.flyTo(hit.lat, hit.lng, Math.min(6, Globe.center().zoom * 1.9)); toast(`${fmt(hit.count)} מצלמות כאן. מתקרב…`); }
      else if (hit.type === 'country') selectCountry(hit.country.code);
    }
  });
  Globe.setCountries(state.countries);
  selectCountry('IL', false);
  Globe.flyTo(31.05, 34.85, 1.0);
  loadCameras();
  setInterval(updateInfoCard, 30000);

  $('#btnSearch').onclick = openSearch;
  $('#btnBrowse').onclick = openCountryPicker;
  $('#btnLibrary').onclick = openLibrary;
  $('#btnAbout').onclick = openAbout;
  $('#btnSources').onclick = openAbout;
  $('#btnPickCountry').onclick = openCountryPicker;
  $('#btnSurprise').onclick = () => surprise();
  $('#topCountry').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  $('#sheet-close').onclick = closeSheet;
  $('#sheet-backdrop').onclick = e => { if (e.target.id === 'sheet-backdrop') closeSheet(); };
  window.addEventListener('popstate', onPopState);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSheet();
    if (e.target.closest('input, select, video')) return;
    if (state.view && e.key === 'ArrowLeft') stepCamera(1);
    if (state.view && e.key === 'ArrowRight') stepCamera(-1);
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card[data-cam]')) { e.preventDefault(); e.target.click(); }
  });
  $('#zoomIn').onclick = () => Globe.zoomBy(1.35);
  $('#zoomOut').onclick = () => Globe.zoomBy(0.74);
  $('#zoomHome').onclick = () => { const c = state.byCode.get(state.country); if (c) Globe.flyTo(c.lat, c.lng, 1.05); };
  $('#btnLayers').onclick = () => { $('#layersPop').hidden = !$('#layersPop').hidden; };
  const layers = () => Globe.setLayers({
    cameras: $('#layerCameras').checked, countries: $('#layerCountries').checked, spin: $('#layerSpin').checked
  });
  ['layerCameras', 'layerCountries', 'layerSpin'].forEach(id => $('#' + id).onchange = layers);


  $$('.bottom-nav button').forEach(b => b.onclick = () => {
    const nav = b.dataset.nav;
    if (nav === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
    if (nav === 'browse') openCountryPicker();
    if (nav === 'search') openSearch();
    if (nav === 'library') openLibrary();
    if (nav === 'about') openAbout();
    $$('.bottom-nav button').forEach(x => x.classList.toggle('is-on', x === b));
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
document.addEventListener('DOMContentLoaded', init);
