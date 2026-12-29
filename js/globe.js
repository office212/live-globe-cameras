/* גלובוס חי — orthographic night globe, canvas 2D.
   Dark navy land, faint graticule, blue atmosphere rim, red country marker,
   teal camera points. Same look as the original live-globe. */
(function () {
  'use strict';
  const D2R = Math.PI / 180;
  let canvas, ctx, W = 0, H = 0, DPR = 1;
  let landRings = [], borders = [];
  let cameras = [], countries = [], selected = null;
  let centerLon = 34.9, centerLat = 28, zoom = 1;
  let velLon = 0, velLat = 0, dragging = false, lastX = 0, lastY = 0, moved = 0;
  let spin = true, showCameras = true, showCountries = true;
  let fly = null, onPick = null, stars = [], raf = 0, lastT = 0, idleSince = Date.now();

  function project(lat, lng) {
    const phi = lat * D2R, lam = (lng - centerLon) * D2R;
    const phi0 = centerLat * D2R;
    const x = Math.cos(phi) * Math.sin(lam);
    const y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam);
    const z = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam);
    const R = radius();
    return { x: W / 2 + R * x, y: H / 2 - R * y, z, R };
  }
  function radius() { return Math.min(W, H) * 0.475 * zoom; }
  function invert(px, py) {
    const R = radius(), x = (px - W / 2) / R, y = (H / 2 - py) / R;
    const rho2 = x * x + y * y;
    if (rho2 > 1) return null;
    const rho = Math.sqrt(rho2), c = Math.asin(Math.min(1, rho));
    const phi0 = centerLat * D2R;
    const lat = Math.asin(Math.cos(c) * Math.sin(phi0) + (rho ? y * Math.sin(c) * Math.cos(phi0) / rho : 0)) / D2R;
    const lng = centerLon + Math.atan2(x * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - y * Math.sin(phi0) * Math.sin(c)) / D2R;
    return { lat, lng: ((lng + 540) % 360) - 180 };
  }

  function drawRing(ring, fill) {
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < ring.length; i++) {
      const p = project(ring[i][1], ring[i][0]);
      if (p.z <= 0.001) { pen = false; continue; }
      if (!pen) { ctx.moveTo(p.x, p.y); pen = true; } else ctx.lineTo(p.x, p.y);
    }
    if (fill) ctx.fill(); else ctx.stroke();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    // stars
    ctx.fillStyle = 'rgba(220,228,255,.75)';
    for (const s of stars) { ctx.globalAlpha = s.a; ctx.fillRect(s.x * W, s.y * H, s.r, s.r); }
    ctx.globalAlpha = 1;
    const cx = W / 2, cy = H / 2, R = radius();
    // atmosphere glow
    const glow = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.16);
    glow.addColorStop(0, 'rgba(70,110,220,0)');
    glow.addColorStop(0.72, 'rgba(70,110,220,.20)');
    glow.addColorStop(1, 'rgba(70,110,220,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.16, 0, 7); ctx.fill();
    // ocean
    const oc = ctx.createRadialGradient(cx - R * .35, cy - R * .4, R * .1, cx, cy, R);
    oc.addColorStop(0, '#101C33'); oc.addColorStop(0.65, '#0A1326'); oc.addColorStop(1, '#060C1A');
    ctx.fillStyle = oc;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
    // graticule
    ctx.strokeStyle = 'rgba(90,120,190,.13)'; ctx.lineWidth = 1;
    for (let lng = -180; lng < 180; lng += 20) {
      ctx.beginPath(); let pen = false;
      for (let lat = -90; lat <= 90; lat += 3) { const p = project(lat, lng); if (p.z <= 0) { pen = false; continue; } pen ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); pen = true; }
      ctx.stroke();
    }
    for (let lat = -80; lat <= 80; lat += 20) {
      ctx.beginPath(); let pen = false;
      for (let lng = -180; lng <= 180; lng += 3) { const p = project(lat, lng); if (p.z <= 0) { pen = false; continue; } pen ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); pen = true; }
      ctx.stroke();
    }
    // land
    ctx.fillStyle = '#152238';
    for (const ring of landRings) drawRing(ring, true);
    ctx.strokeStyle = 'rgba(96,130,196,.38)'; ctx.lineWidth = 0.7;
    for (const ring of borders) drawRing(ring, false);
    // terminator shading
    const shade = ctx.createRadialGradient(cx - R * .55, cy - R * .55, R * .2, cx, cy, R * 1.25);
    shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(0.75, 'rgba(0,0,10,.12)'); shade.addColorStop(1, 'rgba(0,0,10,.5)');
    ctx.fillStyle = shade; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    // camera points / clusters
    if (showCameras && cameras.length) drawCameras();
    // country points
    if (showCountries) {
      for (const c of countries) {
        if (c.code === selected) continue;
        const p = project(c.lat, c.lng);
        if (p.z <= 0.08) continue;
        ctx.fillStyle = 'rgba(255,181,71,.55)';
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.3, 2.0 * zoom * p.z), 0, 7); ctx.fill();
      }
    }
    // selected marker
    const sel = countries.find(c => c.code === selected);
    if (sel) {
      const p = project(sel.lat, sel.lng);
      if (p.z > 0) {
        const pulse = 7 + Math.sin(Date.now() / 420) * 2.2;
        ctx.fillStyle = 'rgba(255,77,77,.25)';
        ctx.beginPath(); ctx.arc(p.x, p.y, pulse + 6, 0, 7); ctx.fill();
        ctx.fillStyle = '#FF4D4D';
        ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.4; ctx.stroke();
      }
    }
    ctx.restore();
    // rim
    ctx.strokeStyle = 'rgba(110,150,235,.55)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
  }

  function drawCameras() {
    const cell = zoom < 1.5 ? 26 : zoom < 2.6 ? 16 : 0;
    if (!cell) {
      ctx.fillStyle = 'rgba(61,219,217,.8)';
      for (const cam of cameras) {
        const p = project(cam.lat, cam.lng);
        if (p.z <= 0.03) continue;
        ctx.fillRect(p.x - 1.4, p.y - 1.4, 2.8, 2.8);
      }
      return;
    }
    const grid = new Map();
    for (const cam of cameras) {
      const p = project(cam.lat, cam.lng);
      if (p.z <= 0.03) continue;
      const k = Math.floor(p.x / cell) + ':' + Math.floor(p.y / cell);
      let g = grid.get(k);
      if (!g) { g = { x: 0, y: 0, n: 0, cam }; grid.set(k, g); }
      g.x += p.x; g.y += p.y; g.n++;
    }
    for (const g of grid.values()) {
      const x = g.x / g.n, y = g.y / g.n;
      if (g.n === 1) {
        ctx.fillStyle = 'rgba(61,219,217,.9)';
        ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill();
      } else {
        const r = Math.min(17, 7 + Math.log10(g.n) * 5);
        ctx.fillStyle = 'rgba(20,90,95,.88)';
        ctx.strokeStyle = 'rgba(61,219,217,.9)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#DFFBFA';
        ctx.font = '700 ' + (g.n > 999 ? 9 : 10.5) + 'px Heebo,sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(g.n > 999 ? Math.round(g.n / 100) / 10 + 'k' : String(g.n), x, y + .5);
      }
    }
    drawCameras._grid = grid; drawCameras._cell = cell;
  }

  function frame(t) {
    const dt = Math.min(50, t - lastT || 16); lastT = t;
    if (fly) {
      const k = Math.min(1, (t - fly.t0) / fly.dur);
      const e = 1 - Math.pow(1 - k, 3);
      let dLon = fly.lng - fly.fromLng;
      dLon = ((dLon + 540) % 360) - 180;
      centerLon = fly.fromLng + dLon * e;
      centerLat = fly.fromLat + (fly.lat - fly.fromLat) * e;
      zoom = fly.fromZoom + (fly.zoom - fly.fromZoom) * e;
      if (k >= 1) fly = null;
    } else if (!dragging) {
      if (Math.abs(velLon) > 0.0004 || Math.abs(velLat) > 0.0004) {
        centerLon += velLon * dt; centerLat += velLat * dt;
        velLon *= 0.94; velLat *= 0.94;
      } else if (spin && Date.now() - idleSince > 3500) {
        centerLon += dt * 0.0016;
      }
      centerLat = Math.max(-72, Math.min(72, centerLat));
    }
    draw();
    raf = requestAnimationFrame(frame);
  }

  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = box.width; H = box.height;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function pick(px, py) {
    // camera cluster / point first
    if (showCameras && cameras.length) {
      if (zoom >= 2.6) {
        let best = null, bd = 16;
        for (const cam of cameras) {
          const p = project(cam.lat, cam.lng);
          if (p.z <= 0.03) continue;
          const d = Math.hypot(p.x - px, p.y - py);
          if (d < bd) { bd = d; best = cam; }
        }
        if (best) return { type: 'camera', camera: best };
      } else if (drawCameras._grid) {
        let best = null, bd = 24;
        for (const g of drawCameras._grid.values()) {
          const d = Math.hypot(g.x / g.n - px, g.y / g.n - py);
          if (d < bd) { bd = d; best = g; }
        }
        if (best) {
          if (best.n === 1) return { type: 'camera', camera: best.cam };
          const inv = invert(best.x / best.n, best.y / best.n);
          return { type: 'cluster', count: best.n, lat: inv ? inv.lat : centerLat, lng: inv ? inv.lng : centerLon };
        }
      }
    }
    let best = null, bd = 34;
    for (const c of countries) {
      const p = project(c.lat, c.lng);
      if (p.z <= 0.05) continue;
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) return { type: 'country', country: best };
    const inv = invert(px, py);
    if (inv) {
      let bc = null, bdd = 1e9;
      for (const c of countries) {
        const d = Math.hypot(c.lat - inv.lat, (c.lng - inv.lng) * Math.cos(inv.lat * D2R));
        if (d < bdd) { bdd = d; bc = c; }
      }
      if (bc && bdd < 14) return { type: 'country', country: bc };
      return { type: 'point', lat: inv.lat, lng: inv.lng };
    }
    return null;
  }

  window.Globe = {
    async init(el, opts) {
      canvas = el; ctx = canvas.getContext('2d'); onPick = opts && opts.onPick;
      stars = Array.from({ length: 170 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.5 + .4, a: .25 + Math.random() * .65 }));
      try {
        const topo = await (await fetch('vendor/countries-110m.json')).json();
        const fc = window.topojson.feature(topo, topo.objects.countries);
        for (const f of fc.features) {
          const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
          for (const poly of polys) for (const ring of poly) { landRings.push(ring); borders.push(ring); }
        }
      } catch (e) { console.warn('land data failed', e); }
      resize();
      window.addEventListener('resize', resize);
      let pinchD = 0;
      canvas.addEventListener('pointerdown', e => {
        dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY;
        velLon = velLat = 0; fly = null; idleSince = Date.now();
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', e => {
        if (!dragging) return;
        const dx = e.clientX - lastX, dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
        const k = 140 / radius();
        centerLon -= dx * k; centerLat += dy * k * 0.8;
        centerLat = Math.max(-72, Math.min(72, centerLat));
        velLon = -dx * k / 16; velLat = dy * k * 0.8 / 16;
        idleSince = Date.now();
      });
      canvas.addEventListener('pointerup', e => {
        dragging = false; idleSince = Date.now();
        if (moved < 6 && onPick) {
          const r = canvas.getBoundingClientRect();
          const hit = pick(e.clientX - r.left, e.clientY - r.top);
          if (hit) onPick(hit);
        }
      });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        zoom = Math.max(0.82, Math.min(6, zoom * (e.deltaY < 0 ? 1.12 : 0.9)));
        idleSince = Date.now();
      }, { passive: false });
      canvas.addEventListener('touchmove', e => {
        if (e.touches.length === 2) {
          const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          if (pinchD) zoom = Math.max(0.82, Math.min(6, zoom * d / pinchD));
          pinchD = d; idleSince = Date.now();
        }
      }, { passive: true });
      canvas.addEventListener('touchend', () => pinchD = 0);
      canvas.addEventListener('dblclick', () => { zoom = Math.min(6, zoom * 1.5); });
      cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    },
    setCameras(list) { cameras = list || []; },
    setCountries(list) { countries = list || []; },
    setSelected(code) { selected = code; },
    setLayers(o) {
      if (o.cameras !== undefined) showCameras = o.cameras;
      if (o.countries !== undefined) showCountries = o.countries;
      if (o.spin !== undefined) spin = o.spin;
    },
    flyTo(lat, lng, z) {
      fly = { t0: performance.now(), dur: 1100, fromLat: centerLat, fromLng: centerLon, fromZoom: zoom, lat, lng, zoom: z || zoom };
      idleSince = Date.now();
    },
    zoomBy(f) { zoom = Math.max(0.82, Math.min(6, zoom * f)); idleSince = Date.now(); },
    center() { return { lat: centerLat, lng: centerLon, zoom }; }
  };
})();
