/* גלובוס חי — real WebGL globe.
   Hand-written shaders, no external libs. Earth texture is rasterized at
   runtime from vendor/countries-110m.json (equirectangular), then lit in
   the fragment shader: diffuse sun, fresnel atmosphere rim, ocean specular.
   Camera markers are one GL points buffer (46k+), clusters are small glass
   bubbles on a 2D overlay. Falls back to a decent 2D canvas if WebGL is
   unavailable. Public API is unchanged for app.js. */
(function () {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const DIST = 4.6;                 // perspective camera distance (sphere r=1)
  const ZOOM_MIN = 0.82, ZOOM_MAX = 6;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const normLng = l => ((l + 540) % 360) - 180;

  let canvas, overlay, octx, gl = null, W = 0, H = 0, DPR = 1;
  let landFeatures = [];            // [{polys:[ring,...]}] ring = [[lng,lat],...]
  let cameras = [], camUnit = null; // Float32Array xyz per camera
  let countries = [], selected = null;
  let centerLon = 34.9, centerLat = 28, zoom = 1, zoomTarget = 1;
  let velLon = 0, velLat = 0, dragging = false, moved = 0, downT = 0;
  let spin = true, showCameras = true, showCountries = true;
  let fly = null, onPick = null, raf = 0, lastT = 0, idleSince = Date.now();
  let clusters = [], clustersDirty = true, lastClusterT = 0, clusterView = null;
  let visible = true, reducedMotion = false;
  const pointers = new Map();
  let pinchD = 0;

  /* ---------- math ---------- */
  function unit(lat, lng) {
    const phi = lat * D2R, lam = lng * D2R, c = Math.cos(phi);
    return [c * Math.sin(lam), Math.sin(phi), c * Math.cos(lam)];
  }
  // rotation matrix rows: Ry(-centerLon) then Rx(centerLat)
  function rotRows() {
    const L = centerLon * D2R, P = centerLat * D2R;
    const cL = Math.cos(L), sL = Math.sin(L), cP = Math.cos(P), sP = Math.sin(P);
    return [
      [cL, 0, -sL],
      [-sP * sL, cP, -sP * cL],
      [cP * sL, sP, cP * cL]
    ];
  }
  function radius() { return Math.min(W, H) * 0.445 * zoom; }
  function projectUnit(u, m) {
    const x = m[0][0] * u[0] + m[0][1] * u[1] + m[0][2] * u[2];
    const y = m[1][0] * u[0] + m[1][1] * u[1] + m[1][2] * u[2];
    const z = m[2][0] * u[0] + m[2][1] * u[1] + m[2][2] * u[2];
    const f = DIST / (DIST - z), R = radius();
    return { x: W / 2 + R * x * f, y: H / 2 - R * y * f, z };
  }
  function project(lat, lng) { return projectUnit(unit(lat, lng), rotRows()); }
  function invert(px, py) {
    const R = radius(), x = (px - W / 2) / R, y = (H / 2 - py) / R;
    const rho2 = x * x + y * y;
    if (rho2 > 1) return null;
    const rho = Math.sqrt(rho2), c = Math.asin(Math.min(1, rho)), phi0 = centerLat * D2R;
    const lat = Math.asin(clamp(Math.cos(c) * Math.sin(phi0) + (rho ? y * Math.sin(c) * Math.cos(phi0) / rho : 0), -1, 1)) * R2D;
    const lng = centerLon + Math.atan2(x * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - y * Math.sin(phi0) * Math.sin(c)) * R2D;
    return { lat, lng: normLng(lng) };
  }

  /* ---------- earth texture (runtime raster) ---------- */
  function pathRing(ctx, ring, w, h, offX) {
    let prevLng = null;
    for (let i = 0; i < ring.length; i++) {
      const lng = ring[i][0], lat = ring[i][1];
      const x = (lng + 180) / 360 * w + offX, y = (90 - lat) / 180 * h;
      if (prevLng === null || Math.abs(lng - prevLng) > 180) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      prevLng = lng;
    }
    ctx.closePath();
  }
  function isAntarctica(f) {
    for (const ring of f.polys) {
      let mn = 999, mx = -999, mnLat = 999;
      for (const p of ring) { mn = Math.min(mn, p[0]); mx = Math.max(mx, p[0]); mnLat = Math.min(mnLat, p[1]); }
      if (mx - mn > 270 && mnLat < -60) return true;
    }
    return false;
  }
  const LAND = ['#273B60', '#223456', '#2C4066', '#24365A', '#1F3050', '#293E63', '#223558'];
  function landColor(i) {
    let h = (i * 2654435761) >>> 0;
    return LAND[h % LAND.length];
  }
  function drawLand(ctx, w, h, mode) {
    // mode: 'color' | 'mask'
    for (let i = 0; i < landFeatures.length; i++) {
      const f = landFeatures[i];
      if (isAntarctica(f)) {
        ctx.fillStyle = mode === 'mask' ? '#fff' : '#2A3D5E';
        ctx.fillRect(0, (90 + 66) / 180 * h, w, h - (90 + 66) / 180 * h);
      }
      for (const off of [-w, 0, w]) {
        ctx.beginPath();
        for (const ring of f.polys) pathRing(ctx, ring, w, h, off);
        if (mode === 'mask') { ctx.fillStyle = '#fff'; ctx.fill('evenodd'); }
        else if (mode === 'glow') {
          ctx.strokeStyle = 'rgba(84,132,235,.09)'; ctx.lineWidth = Math.max(1.6, w / 640);
          ctx.stroke();
        } else if (mode === 'fill') { ctx.fillStyle = landColor(i); ctx.fill('evenodd'); }
        else if (mode === 'border') {
          ctx.strokeStyle = 'rgba(140,175,238,.20)'; ctx.lineWidth = Math.max(0.7, w / 2048);
          ctx.stroke();
        }
      }
    }
  }
  function buildEarthCanvas() {
    const w = 2048, h = 1024;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    // ocean: deep navy, lighter toward equator, darker poles
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0A1526'); g.addColorStop(0.28, '#0D1B34');
    g.addColorStop(0.5, '#0E1E38'); g.addColorStop(0.74, '#0C1930'); g.addColorStop(1, '#081222');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    // soft ocean light patches (bathymetry feel)
    let seed = 42;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 46; i++) {
      const px = rnd() * w, py = h * 0.12 + rnd() * h * 0.76, r = 90 + rnd() * 300;
      const rg = x.createRadialGradient(px, py, 0, px, py, r);
      const warm = rnd() > 0.82;
      rg.addColorStop(0, warm ? 'rgba(70,86,130,.10)' : 'rgba(38,72,138,.13)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = rg; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
    }
    // graticule (curves naturally on the sphere)
    x.strokeStyle = 'rgba(96,128,198,.10)'; x.lineWidth = 1;
    for (let lng = -180; lng < 180; lng += 20) {
      const px = (lng + 180) / 360 * w;
      x.beginPath(); x.moveTo(px, 0); x.lineTo(px, h); x.stroke();
    }
    for (let lat = -80; lat <= 80; lat += 20) {
      const py = (90 - lat) / 180 * h;
      x.strokeStyle = lat === 0 ? 'rgba(110,146,220,.16)' : 'rgba(96,128,198,.10)';
      x.beginPath(); x.moveTo(0, py); x.lineTo(w, py); x.stroke();
    }
    // land: coast glow, fill, borders
    drawLand(x, w, h, 'glow');
    drawLand(x, w, h, 'fill');
    // subtle land texture speckle, clipped roughly by drawing before borders
    x.fillStyle = 'rgba(190,214,255,.05)';
    for (let i = 0; i < 5200; i++) x.fillRect(rnd() * w, rnd() * h, 1.6, 1.6);
    x.fillStyle = 'rgba(0,0,10,.10)';
    for (let i = 0; i < 3800; i++) x.fillRect(rnd() * w, rnd() * h, 1.8, 1.8);
    drawLand(x, w, h, 'border');
    // polar ice sheen
    let ice = x.createLinearGradient(0, 0, 0, h * 0.10);
    ice.addColorStop(0, 'rgba(205,226,255,.30)'); ice.addColorStop(1, 'rgba(205,226,255,0)');
    x.fillStyle = ice; x.fillRect(0, 0, w, h * 0.10);
    ice = x.createLinearGradient(0, h * 0.90, 0, h);
    ice.addColorStop(0, 'rgba(205,226,255,0)'); ice.addColorStop(1, 'rgba(205,226,255,.38)');
    x.fillStyle = ice; x.fillRect(0, h * 0.90, w, h * 0.10);
    return c;
  }
  function buildMaskCanvas() {
    const w = 1024, h = 512;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    drawLand(x, w, h, 'mask');
    return c;
  }

  /* ---------- WebGL ---------- */
  const VS_EARTH = `
    attribute vec3 aPos; attribute vec2 aUv;
    uniform mat3 uRot; uniform vec2 uScale; uniform float uGrow;
    varying vec3 vN; varying vec2 vUv; varying vec2 vXY;
    void main(){
      vec3 p = uRot * aPos;
      vN = p; vUv = aUv; vXY = p.xy;
      float f = ${DIST} / (${DIST} - p.z);
      gl_Position = vec4(p.xy * uScale * f * uGrow, -p.z * 0.45, 1.0);
    }`;
  const FS_EARTH = `
    precision highp float;
    uniform sampler2D uTex; uniform sampler2D uMask; uniform float uTime;
    varying vec3 vN; varying vec2 vUv; varying vec2 vXY;
    void main(){
      vec3 N = normalize(vN);
      vec3 V = vec3(0.0, 0.0, 1.0);
      vec3 L = normalize(vec3(-0.58, 0.42, 0.70));
      vec3 base = texture2D(uTex, vUv).rgb;
      float land = texture2D(uMask, vUv).r;
      float ndl = dot(N, L);
      float diff = clamp(ndl, 0.0, 1.0);
      float day = 0.42 + 0.95 * diff * (0.72 + 0.28 * diff);
      vec3 col = base * day;
      // cool ambient lift on the night side so continents stay readable
      col += base * vec3(0.10, 0.14, 0.24) * (1.0 - diff);
      // terminator warmth
      float term = smoothstep(-0.12, 0.05, ndl) * (1.0 - smoothstep(0.05, 0.42, ndl));
      col += vec3(0.30, 0.16, 0.05) * term * 0.16;
      // ocean specular
      vec3 Hv = normalize(L + V);
      float spec = pow(clamp(dot(N, Hv), 0.0, 1.0), 64.0) * (1.0 - land);
      col += vec3(0.45, 0.62, 0.95) * spec * 0.38 * diff;
      // fresnel atmosphere rim, brighter on the sun side
      float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.9);
      float sunSide = 0.45 + 0.75 * diff;
      col += vec3(0.22, 0.46, 1.00) * fres * sunSide * 0.46;
      // crisp limb line
      float limb = smoothstep(0.965, 1.0, 1.0 - clamp(dot(N, V), 0.0, 1.0));
      col += vec3(0.35, 0.58, 1.0) * limb * 0.20;
      gl_FragColor = vec4(col, 1.0);
    }`;
  const VS_ATMO = `
    attribute vec3 aRing;   // xy: unit direction, z: radius factor (1 = limb)
    uniform vec2 uScale;
    varying float vRf; varying vec2 vDir;
    void main(){
      vRf = aRing.z; vDir = aRing.xy;
      gl_Position = vec4(aRing.xy * aRing.z * uScale, 0.8, 1.0);
    }`;
  const FS_ATMO = `
    precision highp float;
    varying float vRf; varying vec2 vDir;
    void main(){
      float t = clamp((vRf - 1.0) / 0.17, 0.0, 1.0);
      float inten = pow(1.0 - t, 2.4);
      float sunSide = 0.60 + 0.58 * dot(vDir, normalize(vec2(-0.62, 0.45)));
      vec3 col = vec3(0.20, 0.44, 1.0) * inten * sunSide * 0.44;
      gl_FragColor = vec4(col, inten);
    }`;
  const VS_POINT = `
    attribute vec3 aPos;
    uniform mat3 uRot; uniform vec2 uScale; uniform float uSize; uniform float uDpr;
    varying float vFade;
    void main(){
      vec3 p = uRot * aPos;
      float f = ${DIST} / (${DIST} - p.z);
      vFade = smoothstep(0.015, 0.20, p.z);
      float atten = 0.55 + 0.45 * smoothstep(0.0, 0.65, p.z);
      gl_PointSize = (p.z > 0.015) ? uSize * uDpr * atten : 0.0;
      gl_Position = (p.z > 0.015)
        ? vec4(p.xy * uScale * f, -p.z * 0.45 - 0.01, 1.0)
        : vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const FS_POINT = `
    precision highp float;
    uniform vec3 uColor; uniform float uAlpha; uniform float uMode;
    varying float vFade;
    void main(){
      vec2 q = gl_PointCoord - 0.5;
      float d = length(q) * 2.0;
      float a; vec3 col = uColor;
      if (uMode > 0.5) {           // selected: pulsing ring + core
        float ring = smoothstep(0.13, 0.02, abs(d - 0.80));
        float core = smoothstep(0.44, 0.34, d);
        float halo = pow(max(0.0, 1.0 - d), 2.0) * 0.22;
        a = (ring * 0.55 + core + halo) * uAlpha * vFade;
        col = mix(uColor, vec3(1.0), core * 0.18);
      } else {                     // glowing dot
        float core = smoothstep(1.0, 0.18, d);
        float halo = pow(max(0.0, 1.0 - d), 2.2);
        a = (core * 0.92 + halo * 0.26) * uAlpha * vFade;
        col = mix(uColor, vec3(1.0), pow(core, 3.0) * 0.16);
      }
      if (a < 0.004) discard;
      gl_FragColor = vec4(col, a);
    }`;
  const VS_STAR = `
    attribute vec3 aStar; attribute float aSize;
    uniform float uTime; uniform float uDpr;
    varying float vA;
    void main(){
      vA = 0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 0.0011 + aStar.z * 39.0));
      gl_PointSize = aSize * uDpr;
      gl_Position = vec4(aStar.xy, 0.9, 1.0);
    }`;
  const FS_STAR = `
    precision mediump float;
    varying float vA;
    void main(){
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = smoothstep(1.0, 0.1, d) * vA * 0.85;
      if (a < 0.01) discard;
      gl_FragColor = vec4(vec3(0.82, 0.88, 1.0), a);
    }`;

  let progEarth, progAtmo, progPoint, progStar;
  let sphereBuf, sphereUv, sphereIdx, sphereCount = 0;
  let starBuf, starSize, starCount = 0;
  let ringBuf, ringIdx, ringCount = 0;
  let camBuf = null, countryBuf = null, countryCount = 0, selBuf = null;
  let texEarth = null, texMask = null, glReady = false;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('shader', gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    const a = compile(gl.VERTEX_SHADER, vs), b = compile(gl.FRAGMENT_SHADER, fs);
    if (!a || !b) return null;
    gl.attachShader(p, a); gl.attachShader(p, b); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
    const u = {}, at = {};
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) { const info = gl.getActiveAttrib(p, i); at[info.name] = gl.getAttribLocation(p, info.name); }
    return { p, u, a: at };
  }
  function buffer(data, target) {
    const b = gl.createBuffer();
    gl.bindBuffer(target || gl.ARRAY_BUFFER, b);
    gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return b;
  }
  function buildSphere() {
    const segLon = 96, segLat = 64, pos = [], uv = [], idx = [];
    for (let j = 0; j <= segLat; j++) {
      const lat = 90 - j / segLat * 180;
      for (let i = 0; i <= segLon; i++) {
        const lng = i / segLon * 360 - 180;
        const u = unit(lat, lng);
        pos.push(u[0], u[1], u[2]);
        uv.push(i / segLon, 1 - j / segLat);
      }
    }
    for (let j = 0; j < segLat; j++) for (let i = 0; i < segLon; i++) {
      const a = j * (segLon + 1) + i, b = a + segLon + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    sphereBuf = buffer(new Float32Array(pos));
    sphereUv = buffer(new Float32Array(uv));
    sphereIdx = buffer(new Uint16Array(idx), gl.ELEMENT_ARRAY_BUFFER);
    sphereCount = idx.length;
  }
  function buildStars() {
    const n = 430, pos = new Float32Array(n * 3), size = new Float32Array(n);
    let seed = 7;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rnd() * 2 - 1; pos[i * 3 + 1] = rnd() * 2 - 1; pos[i * 3 + 2] = rnd();
      size[i] = 0.7 + Math.pow(rnd(), 2.4) * 2.1;
    }
    starBuf = buffer(pos); starSize = buffer(size); starCount = n;
    // atmosphere ring: annulus from just inside the limb to 1.17R
    const seg = 128, rp = [], ri = [];
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
      rp.push(dx, dy, 0.92, dx, dy, 1.17);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    ringBuf = buffer(new Float32Array(rp));
    ringIdx = buffer(new Uint16Array(ri), gl.ELEMENT_ARRAY_BUFFER);
    ringCount = ri.length;
  }
  function makeTexture(source) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  function uploadCameras() {
    if (!glReady) return;
    if (camBuf) gl.deleteBuffer(camBuf);
    camBuf = cameras.length ? buffer(new Float32Array(camUnit)) : null;
  }
  function uploadCountries() {
    if (!glReady) return;
    const pts = [];
    for (const c of countries) {
      if (c.code === selected) continue;
      const u = unit(c.lat, c.lng);
      pts.push(u[0] * 1.004, u[1] * 1.004, u[2] * 1.004);
    }
    if (countryBuf) gl.deleteBuffer(countryBuf);
    countryBuf = pts.length ? buffer(new Float32Array(pts)) : null;
    countryCount = pts.length / 3;
    const sel = countries.find(c => c.code === selected);
    if (selBuf) { gl.deleteBuffer(selBuf); selBuf = null; }
    if (sel) {
      const u = unit(sel.lat, sel.lng);
      selBuf = buffer(new Float32Array([u[0] * 1.006, u[1] * 1.006, u[2] * 1.006]));
    }
  }
  function initGL() {
    try {
      gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, stencil: false, powerPreference: 'high-performance' })
        || canvas.getContext('experimental-webgl', { alpha: true, antialias: true });
    } catch (e) { gl = null; }
    if (!gl) return false;
    progEarth = program(VS_EARTH, FS_EARTH);
    progAtmo = program(VS_ATMO, FS_ATMO);
    progPoint = program(VS_POINT, FS_POINT);
    progStar = program(VS_STAR, FS_STAR);
    if (!progEarth || !progAtmo || !progPoint || !progStar) { gl = null; return false; }
    buildSphere(); buildStars();
    // placeholder ocean until land texture is ready
    const ph = document.createElement('canvas'); ph.width = ph.height = 4;
    const px = ph.getContext('2d'); px.fillStyle = '#0D1B34'; px.fillRect(0, 0, 4, 4);
    texEarth = makeTexture(ph);
    const pm = document.createElement('canvas'); pm.width = pm.height = 4;
    texMask = makeTexture(pm);
    glReady = true;
    uploadCameras(); uploadCountries();
    return true;
  }
  function refreshEarthTexture() {
    if (!glReady || !landFeatures.length) return;
    const oldE = texEarth, oldM = texMask;
    texEarth = makeTexture(buildEarthCanvas());
    texMask = makeTexture(buildMaskCanvas());
    if (oldE) gl.deleteTexture(oldE);
    if (oldM) gl.deleteTexture(oldM);
  }

  /* ---------- clusters ---------- */
  function recomputeClusters() {
    clusters = []; clustersDirty = false; lastClusterT = performance.now();
    clusterView = { lon: centerLon, lat: centerLat, zoom };
    if (!cameras.length) return;
    const cell = clamp(66 / Math.pow(zoom, 0.62), 28, 66);
    const m = rotRows(), grid = new Map();
    const R = radius(), cx = W / 2, cy = H / 2;
    const m00 = m[0][0], m01 = m[0][1], m02 = m[0][2];
    const m10 = m[1][0], m11 = m[1][1], m12 = m[1][2];
    const m20 = m[2][0], m21 = m[2][1], m22 = m[2][2];
    for (let i = 0; i < cameras.length; i++) {
      const ux = camUnit[i * 3], uy = camUnit[i * 3 + 1], uz = camUnit[i * 3 + 2];
      const z = m20 * ux + m21 * uy + m22 * uz;
      if (z <= 0.04) continue;
      const f = DIST / (DIST - z);
      const px = cx + R * (m00 * ux + m01 * uy + m02 * uz) * f;
      const py = cy - R * (m10 * ux + m11 * uy + m12 * uz) * f;
      const k = (Math.floor(px / cell) + 512) * 8192 + (Math.floor(py / cell) + 512);
      let g = grid.get(k);
      if (!g) { g = { n: 0, ux: 0, uy: 0, uz: 0, cam: cameras[i] }; grid.set(k, g); }
      g.n++; g.ux += ux; g.uy += uy; g.uz += uz;
    }
    for (const g of grid.values()) {
      const len = Math.hypot(g.ux, g.uy, g.uz) || 1;
      const u = [g.ux / len, g.uy / len, g.uz / len];
      clusters.push({
        n: g.n, cam: g.cam, u,
        lat: Math.asin(clamp(u[1], -1, 1)) * R2D,
        lng: Math.atan2(u[0], u[2]) * R2D,
        x: 0, y: 0, z: 0, r: 0
      });
    }
  }
  function clusterAlpha() { return 1 - smooth(2.0, 2.65, zoom); }
  function fmtCount(n) {
    if (n < 1000) return String(n);
    const v = Math.round(n / 100) / 10;
    return (v % 1 === 0 ? String(v | 0) : v.toFixed(1)) + 'k';
  }
  let overlayDrawn = false;
  function drawOverlay() {
    const a = showCameras && clusters.length ? clusterAlpha() : 0;
    if (a <= 0.01) {
      if (overlayDrawn) { octx.clearRect(0, 0, W, H); overlayDrawn = false; }
      return;
    }
    octx.clearRect(0, 0, W, H);
    overlayDrawn = true;
    const m = rotRows();
    // position candidates, then keep only non-overlapping bubbles (largest first)
    const cand = [];
    for (const g of clusters) {
      const p = projectUnit(g.u, m);
      g.x = p.x; g.y = p.y; g.z = p.z; g.r = 0;
      if (p.z > 0.05 && g.n >= 4) cand.push(g);
    }
    cand.sort((p, q) => q.n - p.n);
    const kept = [];
    for (const g of cand) {
      const r = Math.min(13, 8.5 + Math.log10(g.n) * 2.1);
      let clash = false;
      for (const o of kept) {
        if (Math.hypot(g.x - o.x, g.y - o.y) < r + o.r + 3) { clash = true; break; }
      }
      if (!clash) { g.r = r; kept.push(g); }
    }
    octx.textAlign = 'center'; octx.textBaseline = 'middle';
    for (const g of kept) {
      const p = g, r = g.r;
      const fade = a * smooth(0.10, 0.38, p.z);
      // soft halo
      octx.fillStyle = `rgba(61,219,217,${0.10 * fade})`;
      octx.beginPath(); octx.arc(p.x, p.y, r + 4.5, 0, 7); octx.fill();
      // dark glass bubble, thin teal ring: never covers a continent
      octx.fillStyle = `rgba(5,22,28,${0.74 * fade})`;
      octx.strokeStyle = `rgba(61,219,217,${0.85 * fade})`;
      octx.lineWidth = 1;
      octx.beginPath(); octx.arc(p.x, p.y, r, 0, 7); octx.fill(); octx.stroke();
      octx.fillStyle = `rgba(230,255,253,${0.96 * fade})`;
      octx.font = '700 ' + (g.n > 999 ? 9 : 10) + 'px Heebo, system-ui, sans-serif';
      octx.fillText(fmtCount(g.n), p.x, p.y + 0.5);
    }
  }

  /* ---------- render ---------- */
  function mat3Uniform(m) {
    return new Float32Array([
      m[0][0], m[1][0], m[2][0],
      m[0][1], m[1][1], m[2][1],
      m[0][2], m[1][2], m[2][2]
    ]);
  }
  function drawPoints(buf, count, color, size, alpha, mode, additive) {
    if (!buf || !count || alpha <= 0.004) return;
    const pr = progPoint;
    gl.useProgram(pr.p);
    gl.uniformMatrix3fv(pr.u.uRot, false, mat3Uniform(rotRows()));
    gl.uniform2f(pr.u.uScale, 2 * radius() / W, 2 * radius() / H);
    gl.uniform1f(pr.u.uSize, size);
    gl.uniform1f(pr.u.uDpr, DPR);
    gl.uniform3f(pr.u.uColor, color[0], color[1], color[2]);
    gl.uniform1f(pr.u.uAlpha, alpha);
    gl.uniform1f(pr.u.uMode, mode);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(pr.a.aPos);
    gl.vertexAttribPointer(pr.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.depthMask(true);
    gl.disableVertexAttribArray(pr.a.aPos);
  }
  function drawGL(t) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const m = mat3Uniform(rotRows());
    const sx = 2 * radius() / W, sy = 2 * radius() / H;

    // stars
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(progStar.p);
    gl.uniform1f(progStar.u.uTime, t);
    gl.uniform1f(progStar.u.uDpr, DPR);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
    gl.enableVertexAttribArray(progStar.a.aStar);
    gl.vertexAttribPointer(progStar.a.aStar, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, starSize);
    gl.enableVertexAttribArray(progStar.a.aSize);
    gl.vertexAttribPointer(progStar.a.aSize, 1, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, starCount);
    gl.disableVertexAttribArray(progStar.a.aStar);
    gl.disableVertexAttribArray(progStar.a.aSize);

    // atmosphere halo ring (additive; the earth disc covers its inner edge)
    gl.useProgram(progAtmo.p);
    gl.uniform2f(progAtmo.u.uScale, sx, sy);
    gl.bindBuffer(gl.ARRAY_BUFFER, ringBuf);
    gl.enableVertexAttribArray(progAtmo.a.aRing);
    gl.vertexAttribPointer(progAtmo.a.aRing, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ringIdx);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES, ringCount, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);
    gl.disableVertexAttribArray(progAtmo.a.aRing);

    // earth
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(progEarth.p);
    gl.uniformMatrix3fv(progEarth.u.uRot, false, m);
    gl.uniform2f(progEarth.u.uScale, sx, sy);
    gl.uniform1f(progEarth.u.uGrow, 1);
    gl.uniform1f(progEarth.u.uTime, t);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texEarth);
    gl.uniform1i(progEarth.u.uTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texMask);
    gl.uniform1i(progEarth.u.uMask, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, sphereBuf);
    gl.enableVertexAttribArray(progEarth.a.aPos);
    gl.vertexAttribPointer(progEarth.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, sphereUv);
    gl.enableVertexAttribArray(progEarth.a.aUv);
    gl.vertexAttribPointer(progEarth.a.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereIdx);
    gl.drawElements(gl.TRIANGLES, sphereCount, gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(progEarth.a.aPos);
    gl.disableVertexAttribArray(progEarth.a.aUv);

    // markers (depth-tested against the sphere, so the far side is hidden)
    const camIn = smooth(1.45, 2.7, zoom);            // dots take over from clusters
    if (showCameras && camBuf) {
      drawPoints(camBuf, cameras.length, [0.16, 0.78, 0.78],
        2.6 + 1.25 * smooth(1, 4.5, zoom), 0.10 + 0.37 * camIn, 0, true);
    }
    if (showCountries && countryBuf) {
      drawPoints(countryBuf, countryCount, [1.0, 0.71, 0.28],
        3.7, 0.34 * (1 - 0.45 * smooth(2.5, 5, zoom)), 0, false);
    }
    if (selBuf) {
      const pulse = reducedMotion ? 26 : 26 + Math.sin(t / 430) * 3.2;
      drawPoints(selBuf, 1, [1.0, 0.30, 0.30], pulse, 0.98, 1, false);
    }
    gl.disable(gl.BLEND);
  }

  /* ---------- 2D fallback ---------- */
  let ctx2d = null, stars2d = [];
  function draw2D() {
    const ctx = ctx2d;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(220,228,255,.8)';
    for (const s of stars2d) { ctx.globalAlpha = s.a; ctx.fillRect(s.x * W, s.y * H, s.r, s.r); }
    ctx.globalAlpha = 1;
    const cx = W / 2, cy = H / 2, R = radius();
    const glow = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.17);
    glow.addColorStop(0, 'rgba(70,110,220,0)');
    glow.addColorStop(0.72, 'rgba(70,110,220,.22)');
    glow.addColorStop(1, 'rgba(70,110,220,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.17, 0, 7); ctx.fill();
    const oc = ctx.createRadialGradient(cx - R * .35, cy - R * .4, R * .1, cx, cy, R);
    oc.addColorStop(0, '#12203C'); oc.addColorStop(0.65, '#0A1428'); oc.addColorStop(1, '#060C1A');
    ctx.fillStyle = oc;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
    const m = rotRows();
    ctx.fillStyle = '#1B2A47';
    ctx.strokeStyle = 'rgba(110,150,232,.4)'; ctx.lineWidth = 0.7;
    for (const f of landFeatures) for (const ring of f.polys) {
      ctx.beginPath();
      let pen = false;
      for (const p of ring) {
        const pr = projectUnit(unit(p[1], p[0]), m);
        if (pr.z <= 0.001) { pen = false; continue; }
        if (!pen) { ctx.moveTo(pr.x, pr.y); pen = true; } else ctx.lineTo(pr.x, pr.y);
      }
      ctx.fill(); ctx.stroke();
    }
    const shade = ctx.createRadialGradient(cx - R * .55, cy - R * .55, R * .2, cx, cy, R * 1.25);
    shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,10,.5)');
    ctx.fillStyle = shade; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    if (showCameras && cameras.length) {
      ctx.fillStyle = 'rgba(61,219,217,.75)';
      const step = zoom < 2 ? 3 : 1;
      for (let i = 0; i < cameras.length; i += step) {
        const p = projectUnit([camUnit[i * 3], camUnit[i * 3 + 1], camUnit[i * 3 + 2]], m);
        if (p.z <= 0.03) continue;
        ctx.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4);
      }
    }
    if (showCountries) {
      ctx.fillStyle = 'rgba(255,181,71,.55)';
      for (const c of countries) {
        if (c.code === selected) continue;
        const p = project(c.lat, c.lng);
        if (p.z <= 0.08) continue;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, 7); ctx.fill();
      }
    }
    const sel = countries.find(c => c.code === selected);
    if (sel) {
      const p = project(sel.lat, sel.lng);
      if (p.z > 0) {
        ctx.fillStyle = 'rgba(255,77,77,.25)';
        ctx.beginPath(); ctx.arc(p.x, p.y, 12 + Math.sin(Date.now() / 420) * 2.5, 0, 7); ctx.fill();
        ctx.fillStyle = '#FF4D4D';
        ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.4; ctx.stroke();
      }
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(110,150,235,.55)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
  }

  /* ---------- frame loop ---------- */
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = clamp(t - lastT || 16, 1, 50); lastT = t;
    if (document.hidden || !visible || !W) return;
    if (fly) {
      const k = clamp((t - fly.t0) / fly.dur, 0, 1);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      centerLon = fly.fromLng + fly.dLon * e;
      centerLat = fly.fromLat + (fly.lat - fly.fromLat) * e;
      zoom = Math.exp(fly.fromLogZoom + (fly.logZoom - fly.fromLogZoom) * e);
      zoomTarget = zoom;
      if (k >= 1) { fly = null; idleSince = Date.now(); }
    } else if (!dragging) {
      if (Math.abs(velLon) > 0.0006 || Math.abs(velLat) > 0.0006) {
        centerLon += velLon * dt;
        centerLat = clamp(centerLat + velLat * dt, -72, 72);
        const decay = Math.exp(-dt / 320);
        velLon *= decay; velLat *= decay;
      } else if (spin && !reducedMotion && Date.now() - idleSince > 3500) {
        centerLon += dt * 0.0014;   // slow idle spin, ~1.4 deg/s
      }
      if (Math.abs(zoomTarget - zoom) > 0.0005) {
        zoom += (zoomTarget - zoom) * (1 - Math.exp(-dt / 90));
      } else zoom = zoomTarget;
    }
    centerLat = clamp(centerLat, -72, 72);
    // cluster refresh, throttled: bubbles stay anchored to lat/lng meanwhile
    const now = performance.now();
    if (showCameras && cameras.length && clusterAlpha() > 0.01 && (clustersDirty ||
        (now - lastClusterT > 150 && clusterView &&
         (Math.abs(normLng(centerLon - clusterView.lon)) > 0.45 ||
          Math.abs(centerLat - clusterView.lat) > 0.45 ||
          Math.abs(zoom / clusterView.zoom - 1) > 0.04)))) {
      recomputeClusters();
    }
    if (glReady) drawGL(t); else if (ctx2d) draw2D();
    drawOverlay();
  }

  /* ---------- picking ---------- */
  function pick(px, py) {
    const sel = countries.find(c => c.code === selected);
    if (sel) {
      const p = project(sel.lat, sel.lng);
      if (p.z > 0 && Math.hypot(p.x - px, p.y - py) < 18) return { type: 'country', country: sel };
    }
    if (showCameras && cameras.length) {
      if (clusterAlpha() > 0.25) {
        let best = null, bd = 1e9;
        for (const g of clusters) {
          if (!g.r || g.z <= 0.05) continue;
          const d = Math.hypot(g.x - px, g.y - py);
          if (d < g.r + 7 && d < bd) { bd = d; best = g; }
        }
        if (best) return { type: 'cluster', count: best.n, lat: best.lat, lng: best.lng };
      }
      if (zoom >= 1.7) {
        const m = rotRows();
        let best = null, bd = 18;
        for (let i = 0; i < cameras.length; i++) {
          const p = projectUnit([camUnit[i * 3], camUnit[i * 3 + 1], camUnit[i * 3 + 2]], m);
          if (p.z <= 0.03) continue;
          const d = Math.hypot(p.x - px, p.y - py);
          if (d < bd) { bd = d; best = cameras[i]; }
        }
        if (best) return { type: 'camera', camera: best };
      }
    }
    if (showCountries) {
      let best = null, bd = 32;
      for (const c of countries) {
        const p = project(c.lat, c.lng);
        if (p.z <= 0.05) continue;
        const d = Math.hypot(p.x - px, p.y - py);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) return { type: 'country', country: best };
    }
    const inv = invert(px, py);
    if (inv) {
      let bc = null, bdd = 1e9;
      for (const c of countries) {
        const d = Math.hypot(c.lat - inv.lat, normLng(c.lng - inv.lng) * Math.cos(inv.lat * D2R));
        if (d < bdd) { bdd = d; bc = c; }
      }
      if (bc && bdd < 14) return { type: 'country', country: bc };
      return { type: 'point', lat: inv.lat, lng: inv.lng };
    }
    return null;
  }

  /* ---------- sizing ---------- */
  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, box.width); H = Math.max(1, box.height);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    overlay.width = Math.round(W * DPR); overlay.height = Math.round(H * DPR);
    octx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (ctx2d) ctx2d.setTransform(DPR, 0, 0, DPR, 0, 0);
    clustersDirty = true;
  }

  /* ---------- public API (unchanged) ---------- */
  window.Globe = {
    async init(el, opts) {
      canvas = el; onPick = opts && opts.onPick;
      reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      overlay = document.createElement('canvas');
      overlay.className = 'globe-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2';
      canvas.parentElement.appendChild(overlay);
      octx = overlay.getContext('2d');

      const ok = initGL();
      if (!ok) {
        ctx2d = canvas.getContext('2d');
        stars2d = Array.from({ length: 170 }, () => ({
          x: Math.random(), y: Math.random(), r: Math.random() * 1.5 + 0.4, a: 0.25 + Math.random() * 0.65
        }));
      }
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); glReady = false; });
      canvas.addEventListener('webglcontextrestored', () => {
        if (initGL()) refreshEarthTexture();
      });

      resize();
      if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas.parentElement);
      window.addEventListener('resize', resize);
      if (window.IntersectionObserver) {
        new IntersectionObserver(en => { visible = en[0].isIntersecting; }, { threshold: 0.02 })
          .observe(canvas);
      }

      try {
        const topo = await (await fetch('vendor/countries-110m.json')).json();
        const fc = window.topojson.feature(topo, topo.objects.countries);
        landFeatures = fc.features
          .filter(f => f.geometry)
          .map(f => ({
            polys: (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)
              .flatMap(poly => poly)
          }));
        refreshEarthTexture();
      } catch (e) { console.warn('land data failed', e); }

      /* interaction: drag with inertia, pinch, wheel, tap pick */
      canvas.addEventListener('pointerdown', e => {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        dragging = true; moved = 0; downT = Date.now();
        velLon = velLat = 0; fly = null; idleSince = Date.now();
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          pinchD = Math.hypot(a.x - b.x, a.y - b.y);
        }
      });
      canvas.addEventListener('pointermove', e => {
        if (!pointers.has(e.pointerId)) return;
        const prev = pointers.get(e.pointerId);
        const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        idleSince = Date.now();
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchD > 0 && d > 0) {
            zoomTarget = clamp(zoomTarget * d / pinchD, ZOOM_MIN, ZOOM_MAX);
            zoom = clamp(zoom * d / pinchD, ZOOM_MIN, ZOOM_MAX);
          }
          pinchD = d; moved += 10;
          return;
        }
        if (!dragging) return;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = R2D / radius();          // grabbed point follows the finger
        centerLon -= dx * k;
        centerLat = clamp(centerLat + dy * k * 0.85, -72, 72);
        const instLon = -dx * k / 16, instLat = dy * k * 0.85 / 16;
        velLon = velLon * 0.55 + instLon * 0.45;
        velLat = velLat * 0.55 + instLat * 0.45;
      });
      const endPointer = e => {
        const wasTap = dragging && pointers.size === 1 && moved < 6 && Date.now() - downT < 700;
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinchD = 0;
        if (pointers.size === 0) {
          dragging = false; idleSince = Date.now();
          if (reducedMotion) velLon = velLat = 0;
          if (wasTap && onPick) {
            velLon = velLat = 0;
            const r = canvas.getBoundingClientRect();
            const hit = pick(e.clientX - r.left, e.clientY - r.top);
            if (hit) onPick(hit);
          }
        }
      };
      canvas.addEventListener('pointerup', endPointer);
      canvas.addEventListener('pointercancel', endPointer);
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        zoomTarget = clamp(zoomTarget * Math.exp(-e.deltaY * 0.0016), ZOOM_MIN, ZOOM_MAX);
        idleSince = Date.now();
      }, { passive: false });
      canvas.addEventListener('dblclick', () => {
        zoomTarget = clamp(zoomTarget * 1.55, ZOOM_MIN, ZOOM_MAX);
        idleSince = Date.now();
      });

      cancelAnimationFrame(raf);
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
    },
    setCameras(list) {
      cameras = list || [];
      camUnit = new Float32Array(cameras.length * 3);
      for (let i = 0; i < cameras.length; i++) {
        const u = unit(cameras[i].lat, cameras[i].lng);
        camUnit[i * 3] = u[0] * 1.004; camUnit[i * 3 + 1] = u[1] * 1.004; camUnit[i * 3 + 2] = u[2] * 1.004;
      }
      clustersDirty = true;
      uploadCameras();
    },
    setCountries(list) { countries = list || []; uploadCountries(); },
    setSelected(code) { selected = code; uploadCountries(); },
    setLayers(o) {
      if (!o) return;
      if (o.cameras !== undefined) showCameras = o.cameras;
      if (o.countries !== undefined) showCountries = o.countries;
      if (o.spin !== undefined) spin = o.spin;
      idleSince = Date.now();
    },
    flyTo(lat, lng, z) {
      const targetZoom = clamp(z || zoom, ZOOM_MIN, ZOOM_MAX);
      const dLon = normLng(lng - centerLon);
      const dist = Math.hypot(lat - centerLat, dLon);
      fly = {
        t0: performance.now(),
        dur: clamp(750 + dist * 4.2, 800, 1550),
        fromLat: centerLat, fromLng: centerLon, dLon,
        lat: clamp(lat, -72, 72),
        fromLogZoom: Math.log(zoom), logZoom: Math.log(targetZoom)
      };
      idleSince = Date.now();
    },
    zoomBy(f) { zoomTarget = clamp(zoomTarget * f, ZOOM_MIN, ZOOM_MAX); idleSince = Date.now(); },
    center() { return { lat: centerLat, lng: normLng(centerLon), zoom }; }
  };
})();
