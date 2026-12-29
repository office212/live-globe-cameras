/* CamPlayer: live camera video playback with honest failure.
 *
 * Why this exists (diagnosis 2026-12-28, research/video-diagnosis-2026-12-28.md):
 * 80.2% of cameras are still-image-only, and of the 9,296 stream cameras
 * 96.3% have NO still image, so a failed stream has nothing to fall back to.
 * Sampled streams fail often (dead playlists, 400/403/404, no CORS), so
 * playback must detect "never actually moved" and report it, never sit
 * silently on a black/static frame.
 *
 * Usage:
 *   <script src="vendor/hls.min.js"></script>
 *   <script src="js/player.js"></script>
 *   const handle = CamPlayer.play(videoEl, cam, {
 *     onPlaying: () => {},            // first real frame is moving
 *     onFallback: (reason) => {},     // show still image / message instead
 *     onState: (state, detail) => {}  // loading|playing|recovering|stalled|fallback|destroyed
 *   });
 *   handle.destroy();                 // or CamPlayer.destroy() for the current one
 *   CamPlayer.isStream(cam);          // true if cam has a stream URL
 *   CamPlayer.rank(cams);             // new array, best-to-show first
 *
 * cam may be the app object ({streamUrl, imageUrl, source, ...}), a raw
 * data tuple ([name,lat,lng,country,city,source,imageUrl,streamUrl,...]),
 * or a plain stream URL string.
 */
(function () {
  'use strict';

  var FIRST_FRAME_TIMEOUT_MS = 10000;
  var STALL_WINDOW_MS = 6000;
  var TICK_MS = 1000;

  /* Host health from the 2026-12-28 sample (36 stratified streams +
   * 2 per top-14 host; see research/video-diagnosis-2026-12-28.md).
   * Playlist fetched OK with Access-Control-Allow-Origin: * :
   *   skyvdn mcleansfs*, video.dot.state.mn.us, streamlock.net (Seattle),
   *   sha.maryland.gov, cdn3.wowza.com, video.deldot.gov,
   *   itsstreamingno.dotd.la.gov, wzmedia.dot.ca.gov (mixed: some 404).
   * Consistently dead in sample:
   *   wowzaprod*-i.akamaihd.net (400 Invalid URL, no CORS),
   *   stream.oktraffic.org (404), *.nvfast.org / *.its.nv.gov (empty reply),
   *   iowadotsfs*.skyvdn.com (empty reply; mcleansfs* on same CDN is fine),
   *   media-sfs*.vdotcameras.com (404 in 3 of 4 sampled). */
  var GOOD_HOSTS = [
    /(^|\.)mcleansfs\d*\.us-east-1\.skyvdn\.com$/i,
    /(^|\.)video\.dot\.state\.mn\.us$/i,
    /(^|\.)streamlock\.net$/i,
    /(^|\.)sha\.maryland\.gov$/i,
    /(^|\.)cdn3\.wowza\.com$/i,
    /(^|\.)video\.deldot\.gov$/i,
    /(^|\.)itsstreamingno\.dotd\.la\.gov$/i,
    /(^|\.)streamingjxn\d*\.mdottraffic\.com$/i
  ];
  var MIXED_HOSTS = [
    /(^|\.)wzmedia\.dot\.ca\.gov$/i,
    /(^|\.)iowadot\.gov$/i
  ];
  var BAD_HOSTS = [
    /(^|\.)akamaihd\.net$/i,
    /(^|\.)stream\.oktraffic\.org$/i,
    /(^|\.)nvfast\.org$/i,
    /(^|\.)its\.nv\.gov$/i,
    /(^|\.)iowadotsfs\d*\.us-east-1\.skyvdn\.com$/i,
    /(^|\.)vdotcameras\.com$/i
  ];
  /* Per-source playlist success in the stratified sample. */
  var SOURCE_SCORE = {
    'github-opentrafficcammap': 5,        /* 5/5 */
    'live-environment-streams': 2,        /* 6/12 */
    'opentrafficcammap': 0,               /* 2/6, Akamai rows dead */
    'opentrafficcammap-v1': -1,           /* 1/8 */
    'open-eagle-eye': -1,                 /* 1/4, only 46 streams total */
    'github-gordios45-trafficvision': -3  /* 0/1, all oktraffic.org 404 */
  };

  function fields(cam) {
    if (!cam) return { streamUrl: '', imageUrl: '', source: '' };
    if (typeof cam === 'string') return { streamUrl: cam, imageUrl: '', source: '' };
    if (Array.isArray(cam)) {
      return { source: cam[5] || '', imageUrl: cam[6] || '', streamUrl: cam[7] || '' };
    }
    return {
      streamUrl: cam.streamUrl || cam.stream || '',
      imageUrl: cam.imageUrl || cam.img || cam.image || '',
      source: cam.source || ''
    };
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch (e) { return ''; }
  }
  function hostMatches(host, list) {
    for (var i = 0; i < list.length; i++) if (list[i].test(host)) return true;
    return false;
  }

  function isStream(cam) {
    var f = fields(cam);
    return !!f.streamUrl;
  }

  /* Higher is better to show first. Stream+both > known-good stream >
   * stream > known-bad stream > still-only. Still-only is last because
   * it never moves (refreshSec is 60s for 90% of them). */
  function score(cam) {
    var f = fields(cam);
    var dead = cam && cam.dead ? -200 : 0;     /* failed data/health.json checks */
    if (!f.streamUrl) return (f.imageUrl ? 0 : -100) + dead;
    var s = 100 + dead;
    if (f.imageUrl) s += 40;               /* poster + fallback exists */
    var host = hostOf(f.streamUrl);
    if (hostMatches(host, GOOD_HOSTS)) s += 30;
    else if (hostMatches(host, MIXED_HOSTS)) s += 5;
    else if (hostMatches(host, BAD_HOSTS)) s -= 60;
    if (Object.prototype.hasOwnProperty.call(SOURCE_SCORE, f.source)) {
      s += SOURCE_SCORE[f.source];
    }
    if (!/\.m3u8(\?|$)/i.test(f.streamUrl)) s -= 10; /* mp4/extensionless: rare, untested */
    if (/^http:\/\//i.test(f.streamUrl)) s -= 80;     /* mixed content on https pages */
    return s;
  }

  function rank(cams) {
    return (cams || [])
      .map(function (cam, i) { return { cam: cam, i: i, s: score(cam) }; })
      .sort(function (a, b) { return (b.s - a.s) || (a.i - b.i); })
      .map(function (x) { return x.cam; });
  }

  function isBadHost(cam) { return hostMatches(hostOf(fields(cam).streamUrl), BAD_HOSTS); }

  /* Native HLS only where it is the real engine (Safari / iOS).
   * Chrome's canPlayType('application/vnd.apple.mpegurl') can answer
   * "maybe" while native playback of live playlists is unreliable, so
   * when hls.js is supported we prefer hls.js everywhere except Safari.
   * (app.js attachHls() checked canPlayType FIRST, before hls.js.) */
  function isSafariLike() {
    var ua = navigator.userAgent || '';
    var iOS = /iP(hone|ad|od)/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var safari = /Safari\//.test(ua) && !/Chrom(e|ium)\/|CriOS\/|Edg\/|OPR\//.test(ua);
    return iOS || safari;
  }

  var current = null;

  function play(video, cam, callbacks) {
    callbacks = callbacks || {};
    var f = fields(cam);
    if (current && !callbacks.shared) current.destroy(); /* shared: camera wall, many at once */

    var destroyed = false;
    var settled = false;        /* onPlaying or onFallback already fired */
    var playing = false;
    var hls = null;
    var tickTimer = null;
    var firstFrameTimer = null;
    var lastTime = 0;
    var lastAdvanceAt = Date.now();
    var recovered = { network: false, media: false, stall: false };

    function state(name, detail) {
      if (callbacks.onState) {
        try { callbacks.onState(name, detail || {}); } catch (e) { /* listener bug */ }
      }
    }
    function fail(reason) {
      if (destroyed || settled) return;
      settled = true;
      state('fallback', { reason: reason });
      cleanupMedia();
      if (callbacks.onFallback) {
        try { callbacks.onFallback(reason); } catch (e) { /* listener bug */ }
      }
    }
    function succeed() {
      if (destroyed || settled) return;
      settled = true;
      playing = true;
      lastTime = video.currentTime || 0;
      lastAdvanceAt = Date.now();
      if (firstFrameTimer) { clearTimeout(firstFrameTimer); firstFrameTimer = null; }
      state('playing', {});
      if (callbacks.onPlaying) {
        try { callbacks.onPlaying(); } catch (e) { /* listener bug */ }
      }
    }
    function cleanupMedia() {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (firstFrameTimer) { clearTimeout(firstFrameTimer); firstFrameTimer = null; }
      if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
      video.removeEventListener('playing', onPlayingEvent);
      video.removeEventListener('error', onVideoError, true);
      try { video.pause(); } catch (e) {}
      video.removeAttribute('src');
      try { video.load(); } catch (e) {}
    }

    var handle = {
      video: video,
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        cleanupMedia();
        if (current === handle) current = null;
        state('destroyed', {});
      },
      isPlaying: function () { return playing && !destroyed; }
    };
    if (!callbacks.shared) current = handle;

    if (!video || !f.streamUrl) {
      /* Defer so callers can finish wiring UI before the callback. */
      setTimeout(function () { fail('no-stream'); }, 0);
      return handle;
    }

    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.autoplay = true;
    if (f.imageUrl) video.poster = f.imageUrl;
    state('loading', { url: f.streamUrl });

    function onPlayingEvent() {
      /* 'playing' alone can fire on a frozen first frame; require the
       * clock to actually advance before declaring success. The tick
       * loop below confirms within ~1s. */
      if ((video.currentTime || 0) > 0) succeed();
    }
    function onVideoError() {
      if (hls) return; /* hls.js reports its own errors */
      fail('media-error');
    }
    video.addEventListener('playing', onPlayingEvent);
    video.addEventListener('error', onVideoError, true);

    firstFrameTimer = setTimeout(function () {
      if (!settled) fail('timeout-first-frame');
    }, FIRST_FRAME_TIMEOUT_MS);

    /* Stall watchdog: runs before first frame (advance = success) and
     * after it (no advance for STALL_WINDOW_MS = one recovery, then
     * fallback). A user-paused video is not a stall. */
    tickTimer = setInterval(function () {
      if (destroyed) return;
      var t = video.currentTime || 0;
      if (t > lastTime + 0.05) {
        lastTime = t;
        lastAdvanceAt = Date.now();
        if (!settled && video.readyState >= 2) succeed();
        return;
      }
      if (video.paused || video.ended) { lastAdvanceAt = Date.now(); return; }
      if (Date.now() - lastAdvanceAt >= STALL_WINDOW_MS) {
        if (!settled) { fail('timeout-first-frame'); return; }
        if (hls && !recovered.stall) {
          recovered.stall = true;
          lastAdvanceAt = Date.now();
          state('recovering', { reason: 'stall' });
          try { hls.startLoad(); } catch (e) {}
          try { video.play(); } catch (e) {}
        } else {
          /* Was playing, now frozen for good: report, do not sit static. */
          settled = false;
          playing = false;
          fail('stall');
        }
      }
    }, TICK_MS);

    function tryPlay() {
      var p;
      try { p = video.play(); } catch (e) { p = null; }
      if (p && p.catch) {
        p.catch(function () {
          video.muted = true;
          var p2;
          try { p2 = video.play(); } catch (e) { p2 = null; }
          if (p2 && p2.catch) p2.catch(function () { fail('autoplay-blocked'); });
        });
      }
    }

    var isHls = /\.m3u8(\?|$)/i.test(f.streamUrl);
    if (!isHls) {
      video.src = f.streamUrl;
      tryPlay();
    } else if (isSafariLike() &&
               video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = f.streamUrl;
      tryPlay();
    } else if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({
        maxBufferLength: 20,
        liveSyncDurationCount: 3,
        manifestLoadingMaxRetry: 1,
        levelLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 2
      });
      hls.on(window.Hls.Events.ERROR, function (event, data) {
        if (!data || !data.fatal || destroyed) return;
        var H = window.Hls;
        if (data.type === H.ErrorTypes.NETWORK_ERROR && !recovered.network) {
          recovered.network = true;
          state('recovering', { reason: 'network', detail: data.details });
          try { hls.startLoad(); return; } catch (e) {}
        }
        if (data.type === H.ErrorTypes.MEDIA_ERROR && !recovered.media) {
          recovered.media = true;
          state('recovering', { reason: 'media', detail: data.details });
          try { hls.recoverMediaError(); return; } catch (e) {}
        }
        fail(data.type === H.ErrorTypes.NETWORK_ERROR ? 'network' : 'media-error');
      });
      hls.loadSource(f.streamUrl);
      hls.attachMedia(video);
      tryPlay();
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = f.streamUrl;
      tryPlay();
    } else {
      setTimeout(function () { fail('unsupported'); }, 0);
    }

    return handle;
  }

  window.CamPlayer = {
    play: play,
    isStream: isStream,
    isBadHost: isBadHost,
    rank: rank,
    score: score,
    destroy: function () { if (current) current.destroy(); }
  };
})();
