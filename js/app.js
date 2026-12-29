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

const state = {
  countries: [], byCode: new Map(), country: 'IL',
  cameras: [], camIndex: null, camByCountry: new Map(), sources: {},
  favorites: JSON.parse(localStorage.getItem('lgc-favorites') || '[]'),
  recent: JSON.parse(localStorage.getItem('lgc-recent') || '[]'),
  hls: null, camTimer: null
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
  renderRows(false);
}
function pushRecent(item) {
  state.recent = [item, ...state.recent.filter(r => r.id !== item.id)].slice(0, 60);
  saveLists();
}
function countryName(code) {
  const c = state.byCode.get(code);
  return c ? c.nameHe : code;
}

/* ---------- data loading ---------- */
async function loadCountries() {
  try {
    state.countries = await (await fetch('data/countries.json')).json();
  } catch (e) {
    state.countries = [{ code: 'IL', nameHe: 'ישראל', nameEn: 'Israel', lat: 31.05, lng: 34.85, flag: '🇮🇱' }];
  }
  state.byCode = new Map(state.countries.map(c => [c.code, c]));
}
async function loadCameras() {
  try {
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
        refreshSec: t[9] || 60, pageUrl: t[10] || '', region: t[11] || ''
      });
    }
    state.cameras = all;
    for (const cam of all) {
      if (!state.camByCountry.has(cam.country)) state.camByCountry.set(cam.country, []);
      state.camByCountry.get(cam.country).push(cam);
    }
    Globe.setCameras(all);
    updateLegend(); updateInfoCard(); renderRows(false);
    loadWindy();
  } catch (e) {
    console.warn('cameras failed', e);
    $('#globeLegend').textContent = 'מצלמות: לא נטענו';
  }
}
async function loadWindy() {
  if (!WINDY_PROXY_URL) return;
  try {
    const data = await (await fetch(WINDY_PROXY_URL + '?countries=IL')).json();
    const cams = (data.cameras || []).filter(c => c.imageUrl);
    if (!cams.length) return;
    state.sources.windy = { label: 'Windy Webcams', license: 'Webcams provided by windy.com, add a webcam', count: cams.length };
    for (const cam of cams) {
      state.cameras.push(cam);
      if (!state.camByCountry.has(cam.country)) state.camByCountry.set(cam.country, []);
      state.camByCountry.get(cam.country).push(cam);
    }
    Globe.setCameras(state.cameras);
    updateLegend(); updateInfoCard(); renderRows(false);
  } catch (e) { console.warn('windy proxy failed', e); }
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

function renderRows(scrollTop = true) {
  const code = state.country, name = countryName(code);
  const rows = [];
  const camsHere = state.camByCountry.get(code) || [];
  const shown = CamPlayer.rank(camsHere.filter(c => c.imageUrl || c.streamUrl)).slice(0, 24);
  rows.push(rowHtml('cams', `מצלמות מ${name}`, camsHere.length ? `${fmt(camsHere.length)} מצלמות ציבוריות` : '',
    shown.length ? shown.map(camCard).join('') : emptyRow(state.cameras.length ? `אין מצלמות ציבוריות מ${name} במאגר עדיין. נסו מדינה אחרת, למשל ארצות הברית או ספרד.` : 'המצלמות נטענות…'),
    camsHere.length > 24 ? 'כל המצלמות' : ''));
  const world = CamPlayer.rank(state.cameras.filter(c => (c.imageUrl || c.streamUrl) && c.country !== code));
  const sample = [];
  const step = Math.max(1, Math.floor(Math.min(world.length, 2400) / 24));
  for (let i = 0; i < world.length && sample.length < 24; i += step) sample.push(world[i]);
  if (sample.length) rows.push(rowHtml('camsworld', 'מצלמות מהעולם', 'וידאו חי קודם, אחר כך תמונות מתרעננות', sample.map(camCard).join(''), 'חיפוש מצלמות'));
  const favCams = state.favorites.filter(f => f.kind === 'camera');
  if (favCams.length) rows.push(rowHtml('favs', '⭐ המצלמות המועדפות שלי', '', favCams.slice(0, 24).map(favCard).join('')));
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
      if (cam) openCamera(cam);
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
  });
}
function serializeFav(item) {
  const { raw, ...rest } = item;
  return rest;
}
function findCamById(id) {
  const fav = state.favorites.find(x => x.id === id);
  if (fav && fav.cam) return fav.cam;
  return state.cameras.find(c => camId(c) === id);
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
  renderRows(false);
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
  $('#countryChips').innerHTML = POPULAR.filter(c => state.byCode.has(c))
    .map(c => `<button class="pill${c === state.country ? ' is-on' : ''}" data-code="${c}">${esc(countryName(c))}</button>`).join('');
  $$('#countryChips .pill').forEach(p => p.onclick = () => selectCountry(p.dataset.code));
}

/* ---------- camera sheet ---------- */
function startStill(cam) {
  const stage = $('#camStage');
  if (!stage) return;
  stage.innerHTML = `<img id="camImg" src="${esc(cam.imageUrl)}" alt="${esc(cam.name)}" referrerpolicy="no-referrer">
    <span class="live-badge cam-badge still" style="position:absolute;top:10px;inset-inline-start:10px">תמונה מתרעננת</span>`;
  const img = $('#camImg');
  const upd = () => { const u = $('#camUpdated'); if (u) u.textContent = 'עודכן ' + new Date().toLocaleTimeString('he-IL') + ` · מתרענן כל ${cam.refreshSec || 60} שניות`; };
  img.onload = upd;
  img.onerror = () => { const u = $('#camUpdated'); if (u) u.textContent = 'התמונה לא נטענה כרגע. ייתכן שהמצלמה כבויה זמנית.'; };
  upd();
  clearInterval(state.camTimer);
  state.camTimer = setInterval(() => {
    const sep = cam.imageUrl.includes('?') ? '&' : '?';
    img.src = cam.imageUrl + sep + '_t=' + Date.now();
  }, Math.max(10, cam.refreshSec || 60) * 1000);
}
function startOffline(cam) {
  const stage = $('#camStage');
  if (!stage) return;
  stage.innerHTML = `<div class="cam-offline"><span style="font-size:40px">📷</span>
    <p>הזרם של המצלמה הזו לא עולה כרגע אצל המפעיל.</p>
    <button class="btn-amber" id="camNext">מצלמה חיה אחרת</button></div>`;
  const u = $('#camUpdated'); if (u) u.textContent = 'השידור כבוי או חסום כרגע. זה קורה במצלמות ציבוריות.';
  $('#camNext').onclick = () => surprise();
}
function openCamera(cam) {
  const item = camItem(cam);
  pushRecent(serializeFav(item));
  const srcLabel = (state.sources[cam.source] && state.sources[cam.source].label) || cam.source;
  const hasStream = !!(cam.streamUrl);
  openSheet(cam.name, `
    <div class="cam-stage" id="camStage">
      ${hasStream ? '<video id="camVideo" controls playsinline muted autoplay></video><span class="live-badge cam-badge" id="camBadge" style="position:absolute;top:10px;inset-inline-start:10px">מתחבר לזרם…</span><span class="cam-loading" id="camLoading"></span>'
        : `<img id="camImg" src="${esc(cam.imageUrl)}" alt="${esc(cam.name)}" referrerpolicy="no-referrer"><span class="live-badge cam-badge still" style="position:absolute;top:10px;inset-inline-start:10px">תמונה מתרעננת</span>`}
    </div>
    <p class="cam-meta">
      ${esc([cam.city, cam.region, countryName(cam.country)].filter(Boolean).join(' · '))}<br>
      סוג: ${esc(TYPE_HE[cam.type] || 'מצלמה')} · מקור: ${esc(srcLabel)}<br>
      ${cam.source === 'live-environment-streams' ? 'קרדיט: Live Environment Streams (CC BY 4.0), הזרם שייך לרשות הדרכים המפרסמת.<br>' : ''}
      ${cam.source === 'open-eagle-eye' ? 'קרדיט: Open Eagle Eye registry (MIT), נתוני מקום נגזרים מ־GeoNames (CC BY 4.0).<br>' : ''}
      ${cam.source === 'windy' ? 'Webcams provided by windy.com, <a href="https://www.windy.com/webcams" target="_blank" rel="noopener">add a webcam</a>.<br>' : ''}
      <span id="camUpdated"></span>
    </p>
    <div class="cam-actions">
      <button class="btn-amber" id="camFav">${isFav(item.id) ? '★ במועדפים' : '☆ הוספה למועדפים'}</button>
      <button class="btn-dark" id="camFly">הצגה על הגלובוס</button>
      ${cam.pageUrl ? `<a class="btn-dark" style="text-decoration:none" href="${esc(cam.pageUrl)}" target="_blank" rel="noopener">המקור המקורי ↗</a>` : ''}
      ${cam.imageUrl ? `<a class="btn-dark" style="text-decoration:none" href="${esc(cam.imageUrl)}" target="_blank" rel="noopener">תמונה מלאה ↗</a>` : ''}
    </div>`);
  $('#camFav').onclick = () => { toggleFav(serializeFav(item)); $('#camFav').textContent = isFav(item.id) ? '★ במועדפים' : '☆ הוספה למועדפים'; };
  $('#camFly').onclick = () => { closeSheet(); Globe.flyTo(cam.lat, cam.lng, 3.2); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  clearInterval(state.camTimer);
  if (window.CamPlayer) CamPlayer.destroy();
  if (hasStream) {
    $('#camUpdated').textContent = 'מתחבר לזרם הווידאו מהמפעיל…';
    CamPlayer.play($('#camVideo'), cam, {
      onPlaying() {
        const b = $('#camBadge'); if (b) { b.textContent = '● LIVE · וידאו חי'; b.classList.add('playing'); }
        const l = $('#camLoading'); if (l) l.remove();
        const u = $('#camUpdated'); if (u) u.textContent = 'זרם וידאו חי מהמפעיל, זז עכשיו.';
      },
      onFallback() {
        if (cam.imageUrl) { startStill(cam); toast('הווידאו לא עלה, עברנו לתמונה מתרעננת.'); }
        else startOffline(cam);
      }
    });
  } else if (cam.imageUrl) {
    startStill(cam);
  }
}

/* ---------- sheets ---------- */
function openSheet(title, html) {
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = html;
  $('#sheet-backdrop').hidden = false;
  bindCards();
}
function closeSheet() {
  $('#sheet-backdrop').hidden = true;
  clearInterval(state.camTimer);
  if (window.CamPlayer) CamPlayer.destroy();
  const v = $('#camVideo');
  if (v) { v.pause(); v.removeAttribute('src'); }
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
    ${favs.length ? favs.map(camListRow).join('') : '<p class="row-empty">עוד אין מועדפים. לחצו ☆ על מצלמה.</p>'}
    <div class="section-label">אחרונות</div>
    ${rec.length ? rec.slice(0, 20).map(camListRow).join('') : '<p class="row-empty">עוד לא פתחתם מצלמה.</p>'}`);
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
function surprise() {
  const ranked = CamPlayer.rank(state.cameras.filter(c => c.imageUrl || c.streamUrl));
  if (!ranked.length) { toast('המצלמות עוד נטענות…'); return; }
  const pool = ranked.slice(0, Math.min(3000, ranked.length));
  openCamera(pool[Math.floor(Math.random() * pool.length)]);
}

/* ---------- init ---------- */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
}
async function init() {
  $('#greeting').textContent = greeting();
  await loadCountries();
  renderCountryChips();
  await Globe.init($('#globe'), {
    onPick(hit) {
      if (hit.type === 'camera') openCamera(hit.camera);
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
  $('#btnSurprise').onclick = surprise;
  $('#topCountry').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  $('#sheet-close').onclick = closeSheet;
  $('#sheet-backdrop').onclick = e => { if (e.target.id === 'sheet-backdrop') closeSheet(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  $('#zoomIn').onclick = () => Globe.zoomBy(1.35);
  $('#zoomOut').onclick = () => Globe.zoomBy(0.74);
  $('#zoomHome').onclick = () => { const c = state.byCode.get(state.country); if (c) Globe.flyTo(c.lat, c.lng, 1.05); };
  $('#btnLayers').onclick = () => { $('#layersPop').hidden = !$('#layersPop').hidden; };
  const layers = () => Globe.setLayers({
    cameras: $('#layerCameras').checked, countries: $('#layerCountries').checked, spin: $('#layerSpin').checked
  });
  ['layerCameras', 'layerCountries', 'layerSpin'].forEach(id => $('#' + id).onchange = layers);


  $$('.bottom-nav button').forEach(b => b.onclick = () => {
    $$('.bottom-nav button').forEach(x => x.classList.toggle('is-on', x === b));
    const nav = b.dataset.nav;
    if (nav === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
    if (nav === 'browse') openCountryPicker();
    if (nav === 'search') openSearch();
    if (nav === 'library') openLibrary();
    if (nav === 'about') openAbout();
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
document.addEventListener('DOMContentLoaded', init);
