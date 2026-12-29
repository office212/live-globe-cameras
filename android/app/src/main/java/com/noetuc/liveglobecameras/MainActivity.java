package com.noetuc.liveglobecameras;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.VideoView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.Executors;

/**
 * גלובוס חי · מצלמות — native Android, cameras only.
 * Same design language as live-globe and the web version: night navy globe
 * with atmosphere glow and stars, amber surprise button, glassy cards,
 * huge Hebrew display type, bottom nav, full RTL. Camera data is shared
 * with the web version: the app reads data/cameras/*.json (and the world
 * outline vendor/countries-110m.json) from the GitHub Pages site, so one
 * data update reaches both. No WebView.
 *
 * Honest media states: a stream camera shows a red LIVE badge only after
 * the player actually prepared and started; a still camera is labeled
 * "תמונה מתרעננת" with the time of the last successful refresh. If a
 * stream fails, the card falls back to the refreshing still instead of
 * a black box.
 */
public class MainActivity extends Activity {
    static final String SITE_BASE = "https://office212.github.io/live-globe-cameras/";
    static final String DATA_BASE = SITE_BASE + "data/cameras/";
    // Holds the Windy key; image links are fetched fresh, never shipped in the APK.
    static final String WINDY_PROXY = "https://live-globe-cameras-windy.ccdesign-nys.workers.dev";
    // The only countries the proxy answers for, see proxy/windy-worker.js.
    static final List<String> WINDY_COUNTRIES = Arrays.asList("IL", "GR", "IN", "TR", "MX", "AR", "NL", "KR");
    // Tells the proxy this is the app. It is public, not a secret.
    static final String APP_ID = "com.noetuc.liveglobecameras";
    static final int SURPRISE_TRIES = 6;
    static final int STREAM_TIMEOUT_MS = 15000;
    // live-globe tokens, identical to the web version
    static final int NIGHT = 0xFF070A12, SURFACE = 0xFF0F1422, RAISED = 0xFF1A2133;
    static final int LINE = 0xFF262F47, TEXT = 0xFFF2EFE8, MUTED = 0xFF8C93A6;
    static final int ACCENT = 0xFFFFB547, ACCENT_INK = 0xFF241500;
    static final int ONAIR = 0xFFFF4D4D, CAM = 0xFF3DDBD9;

    static final Map<String, String> COUNTRY_HE = new HashMap<>();
    static {
        COUNTRY_HE.put("US", "ארצות הברית"); COUNTRY_HE.put("ES", "ספרד");
        COUNTRY_HE.put("ZA", "דרום אפריקה"); COUNTRY_HE.put("HK", "הונג קונג");
        COUNTRY_HE.put("FI", "פינלנד"); COUNTRY_HE.put("GB", "בריטניה");
        COUNTRY_HE.put("ID", "אינדונזיה"); COUNTRY_HE.put("NZ", "ניו זילנד");
        COUNTRY_HE.put("AU", "אוסטרליה"); COUNTRY_HE.put("BR", "ברזיל");
        COUNTRY_HE.put("TH", "תאילנד"); COUNTRY_HE.put("NO", "נורווגיה");
        COUNTRY_HE.put("SG", "סינגפור"); COUNTRY_HE.put("TW", "טייוואן");
        COUNTRY_HE.put("JP", "יפן"); COUNTRY_HE.put("CA", "קנדה");
        COUNTRY_HE.put("CH", "שווייץ"); COUNTRY_HE.put("DE", "גרמניה");
        COUNTRY_HE.put("FR", "צרפת"); COUNTRY_HE.put("AT", "אוסטריה");
        COUNTRY_HE.put("IT", "איטליה"); COUNTRY_HE.put("RU", "רוסיה");
        COUNTRY_HE.put("SA", "ערב הסעודית"); COUNTRY_HE.put("IL", "ישראל");
    }
    static String countryHe(String code) {
        String he = COUNTRY_HE.get(code);
        return he != null ? he : code;
    }

    static class Camera {
        String name, country, city, source, imageUrl, streamUrl, type, pageUrl, region;
        double lat, lng;
        int refreshSec;
        boolean approx, dead;
        String searchKey = "";
        void buildSearchKey() {
            searchKey = (name + " " + city + " " + region + " " + country
                    + " " + countryHe(country)).toLowerCase(Locale.ROOT);
        }
        String key() {
            return camKey("windy".equals(source) ? pageUrl : hasImage() ? imageUrl : streamUrl);
        }
        /** The same link the site shares, see camHash() in js/app.js. */
        String link() {
            return SITE_BASE + "#cam=" + key() + ("windy".equals(source) ? "&windy=" + country : "");
        }
        String id() { return source + ":" + lat + "," + lng + ":" + name; }
        boolean hasStream() { return streamUrl != null && !streamUrl.isEmpty(); }
        boolean hasImage() { return imageUrl != null && !imageUrl.isEmpty(); }
        boolean usable() { return hasImage() || hasStream(); }
    }

    /** cyrb53 in base 36, identical to hashKey() in js/app.js. */
    static String camKey(String s) {
        int h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (int i = 0; i < s.length(); i++) {
            h1 = (h1 ^ s.charAt(i)) * (int) 2654435761L;
            h2 = (h2 ^ s.charAt(i)) * 1597334677;
        }
        h1 = ((h1 ^ (h1 >>> 16)) * (int) 2246822507L) ^ ((h2 ^ (h2 >>> 13)) * (int) 3266489909L);
        h2 = ((h2 ^ (h2 >>> 16)) * (int) 2246822507L) ^ ((h1 ^ (h1 >>> 13)) * (int) 3266489909L);
        return Long.toString(((h2 & 0x1FFFFFL) << 32) | (h1 & 0xFFFFFFFFL), 36);
    }

    final List<Camera> cameras = new ArrayList<>();
    final Set<String> windyAsked = new HashSet<>();
    AlertDialog cameraDialog;
    final Map<String, List<Camera>> byCountry = new HashMap<>();
    final ExecutorService io = Executors.newFixedThreadPool(4);
    final Handler ui = new Handler(Looper.getMainLooper());
    GlobeView globe;
    TextView status, displayName, sectionTitle, sectionCount, countryPill;
    ListView list;
    ArrayAdapter<String> adapter;
    List<Camera> shown = new ArrayList<>();
    String country = "IL";
    EditText searchBox;
    final Map<Double, List<double[]>> clusterCache = new HashMap<>();
    SharedPreferences prefs;
    final List<TextView> navItems = new ArrayList<>();
    boolean landscape;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("lgc", MODE_PRIVATE);
        landscape = getResources().getConfiguration().orientation
                == android.content.res.Configuration.ORIENTATION_LANDSCAPE;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(NIGHT);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setPadding(dp(16), dp(10), dp(16), 0);

        // ---- header: red live dot + display title + country pill ----
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView dot = text("●", 13, ONAIR, true);
        header.addView(dot);
        TextView title = text(" גלובוס חי", 27, TEXT, true);
        title.setTypeface(Typeface.create("sans-serif-condensed", Typeface.BOLD));
        header.addView(title);
        TextView title2 = text(" · מצלמות", 17, ACCENT, true);
        header.addView(title2);
        View spacer = new View(this);
        header.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1));
        countryPill = text(countryHe(country) + " ▾", 14, TEXT, true);
        countryPill.setBackground(glass(999, 0xE61A2133, LINE));
        countryPill.setPadding(dp(14), dp(7), dp(14), dp(7));
        countryPill.setOnClickListener(v -> pickCountry());
        header.addView(countryPill);
        root.addView(header);

        status = text("המצלמות נטענות…", 13, MUTED, false);
        status.setPadding(0, dp(2), dp(2), dp(4));
        status.setOnClickListener(v -> {
            if (cameras.isEmpty()) { status.setText("המצלמות נטענות…"); loadData(); }
        });
        root.addView(status);

        // ---- globe with floating zoom controls, like live-globe ----
        FrameLayout globeWrap = new FrameLayout(this);
        globe = new GlobeView();
        globeWrap.addView(globe, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout zoomCol = new LinearLayout(this);
        zoomCol.setOrientation(LinearLayout.VERTICAL);
        zoomCol.addView(roundBtn("+", v -> globe.zoomBy(1.4)));
        zoomCol.addView(roundBtn("−", v -> globe.zoomBy(1 / 1.4)));
        zoomCol.addView(roundBtn("◎", v -> globe.resetView()));
        FrameLayout.LayoutParams zlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        zlp.gravity = Gravity.LEFT | Gravity.CENTER_VERTICAL;
        zlp.leftMargin = dp(2);
        globeWrap.addView(zoomCol, zlp);
        root.addView(globeWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(landscape ? 190 : 300)));

        // ---- display block: eyebrow + huge country name ----
        if (!landscape) {
            TextView eyebrow = text("עכשיו על הגלובוס", 14, ACCENT, true);
            eyebrow.setPadding(0, dp(6), 0, 0);
            root.addView(eyebrow);
            displayName = text("ישראל", 46, TEXT, true);
            displayName.setTypeface(Typeface.create("sans-serif-condensed", Typeface.BOLD));
            displayName.setIncludeFontPadding(false);
            root.addView(displayName);
            TextView hint = text("סובבו את הגלובוס ולחצו על אשכול מצלמות", 14, MUTED, false);
            hint.setPadding(0, dp(2), 0, dp(10));
            root.addView(hint);
        } else {
            displayName = text("ישראל", 1, NIGHT, false); // kept for updates, not shown
        }

        // ---- amber surprise + dark country button ----
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        Button surpriseBtn = new Button(this);
        surpriseBtn.setText("▶  הפתיעו אותי");
        surpriseBtn.setTextColor(ACCENT_INK);
        surpriseBtn.setTextSize(17);
        surpriseBtn.setTypeface(Typeface.DEFAULT_BOLD);
        surpriseBtn.setAllCaps(false);
        surpriseBtn.setBackground(glass(14, ACCENT, ACCENT));
        surpriseBtn.setOnClickListener(v -> surprise());
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(0, dp(52), 1.25f);
        slp.setMarginEnd(dp(10));
        actions.addView(surpriseBtn, slp);
        Button countryBtn = new Button(this);
        countryBtn.setText("בחירת מדינה");
        countryBtn.setTextColor(TEXT);
        countryBtn.setTextSize(16);
        countryBtn.setTypeface(Typeface.DEFAULT_BOLD);
        countryBtn.setAllCaps(false);
        countryBtn.setBackground(glass(14, RAISED, LINE));
        countryBtn.setOnClickListener(v -> pickCountry());
        actions.addView(countryBtn, new LinearLayout.LayoutParams(0, dp(52), 1f));
        root.addView(actions);

        // ---- search, glassy ----
        searchBox = new EditText(this);
        searchBox.setHint("חיפוש מצלמה, עיר או מדינה…");
        searchBox.setTextColor(TEXT);
        searchBox.setHintTextColor(MUTED);
        searchBox.setTextSize(15);
        searchBox.setSingleLine(true);
        searchBox.setBackground(glass(14, 0xE60F1422, LINE));
        searchBox.setPadding(dp(16), dp(11), dp(16), dp(11));
        LinearLayout.LayoutParams qlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        qlp.topMargin = dp(10);
        root.addView(searchBox, qlp);
        searchBox.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) { showSearch(s.toString()); }
            public void afterTextChanged(Editable s) {}
        });

        // ---- section header ----
        LinearLayout sec = new LinearLayout(this);
        sec.setOrientation(LinearLayout.HORIZONTAL);
        sec.setGravity(Gravity.CENTER_VERTICAL);
        sec.setPadding(dp(2), dp(12), dp(2), dp(6));
        sectionTitle = text("מצלמות", 16, TEXT, true);
        sec.addView(sectionTitle);
        View secSpacer = new View(this);
        sec.addView(secSpacer, new LinearLayout.LayoutParams(0, 1, 1));
        sectionCount = text("", 13, MUTED, false);
        sec.addView(sectionCount);
        root.addView(sec);

        // ---- camera list, glassy rows, stream cameras first ----
        list = new ListView(this);
        list.setBackgroundColor(Color.TRANSPARENT);
        list.setDivider(new ColorDrawable(0x33262F47));
        list.setDividerHeight(1);
        list.setSelector(new ColorDrawable(0x221A2133));
        adapter = new ArrayAdapter<String>(this, 0, new ArrayList<>()) {
            @Override public View getView(int pos, View convert, ViewGroup parent) {
                LinearLayout row;
                TextView badge, name, meta, star;
                if (convert instanceof LinearLayout && convert.getTag() instanceof TextView[]) {
                    row = (LinearLayout) convert;
                    TextView[] h = (TextView[]) convert.getTag();
                    badge = h[0]; name = h[1]; meta = h[2]; star = h[3];
                } else {
                    row = new LinearLayout(MainActivity.this);
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    row.setGravity(Gravity.CENTER_VERTICAL);
                    row.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
                    row.setPadding(dp(6), dp(10), dp(6), dp(10));
                    badge = text("", 11, CAM, true);
                    badge.setGravity(Gravity.CENTER);
                    badge.setPadding(dp(8), dp(4), dp(8), dp(4));
                    row.addView(badge);
                    LinearLayout col = new LinearLayout(MainActivity.this);
                    col.setOrientation(LinearLayout.VERTICAL);
                    name = text("", 15, TEXT, true);
                    name.setSingleLine(true);
                    name.setEllipsize(android.text.TextUtils.TruncateAt.END);
                    meta = text("", 12.5f, MUTED, false);
                    meta.setSingleLine(true);
                    meta.setEllipsize(android.text.TextUtils.TruncateAt.END);
                    col.addView(name);
                    col.addView(meta);
                    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0,
                            ViewGroup.LayoutParams.WRAP_CONTENT, 1);
                    clp.setMarginStart(dp(10));
                    clp.setMarginEnd(dp(8));
                    row.addView(col, clp);
                    star = text("", 16, ACCENT, false);
                    row.addView(star);
                    row.setTag(new TextView[]{badge, name, meta, star});
                }
                if (pos >= shown.size()) return row;
                Camera c = shown.get(pos);
                if (c.hasStream()) {
                    badge.setText("● וידאו");
                    badge.setTextColor(ONAIR);
                    badge.setBackground(glass(999, 0x33FF4D4D, 0x66FF4D4D));
                } else {
                    badge.setText("תמונה");
                    badge.setTextColor(CAM);
                    badge.setBackground(glass(999, 0x223DDBD9, 0x553DDBD9));
                }
                name.setText(c.name);
                meta.setText(joinNonEmpty(" · ", c.city, c.region, countryHe(c.country)));
                star.setText(favoriteIds().contains(c.id()) ? "★" : "");
                return row;
            }
        };
        list.setAdapter(adapter);
        list.setOnItemClickListener((p, v, pos, id) -> {
            if (pos < shown.size()) openCamera(shown.get(pos));
        });
        root.addView(list, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        // ---- bottom nav, like live-globe ----
        LinearLayout nav = new LinearLayout(this);
        nav.setOrientation(LinearLayout.HORIZONTAL);
        nav.setBackgroundColor(0xF20B0F1A);
        nav.setPadding(dp(4), dp(6), dp(4), dp(8));
        String[][] items = {
                {"⌂", "בית"}, {"⌕", "חיפוש"}, {"★", "מועדפים"},
                {"◷", "אחרונים"}, {"◎", "מדינות"}};
        for (int i = 0; i < items.length; i++) {
            final int idx = i;
            TextView item = text(items[i][0] + "\n" + items[i][1], 12, MUTED, false);
            item.setGravity(Gravity.CENTER);
            item.setLineSpacing(0, 1.15f);
            item.setPadding(0, dp(4), 0, dp(2));
            item.setOnClickListener(v -> onNav(idx));
            navItems.add(item);
            nav.addView(item, new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        }
        // nav sits edge to edge: cancel the root side padding for this row
        LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nlp.leftMargin = -dp(16);
        nlp.rightMargin = -dp(16);
        root.addView(nav, nlp);
        setActiveNav(0);

        setContentView(root);
        loadData();
        loadLand();
    }

    void onNav(int idx) {
        setActiveNav(idx);
        switch (idx) {
            case 0:
                searchBox.setText("");
                showCountry(country);
                globe.resetView();
                break;
            case 1:
                searchBox.requestFocus();
                getWindow().setSoftInputMode(
                        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
                break;
            case 2: showFavorites(); break;
            case 3: showRecent(); break;
            default: pickCountry(); break;
        }
    }

    void setActiveNav(int idx) {
        for (int i = 0; i < navItems.size(); i++) {
            navItems.get(i).setTextColor(i == idx ? ACCENT : MUTED);
            navItems.get(i).setTypeface(i == idx ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
    }

    @Override protected void onDestroy() {
        if (globe != null) globe.stopAnimations();
        io.shutdownNow();
        super.onDestroy();
    }

    // ---------- small UI helpers ----------
    TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(sp);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    GradientDrawable glass(int radiusDp, int fill, int stroke) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setCornerRadius(dp(radiusDp));
        g.setColor(fill);
        g.setStroke(Math.max(1, dp(1)), stroke);
        return g;
    }

    TextView roundBtn(String label, View.OnClickListener click) {
        TextView b = text(label, 18, TEXT, false);
        b.setGravity(Gravity.CENTER);
        b.setBackground(glass(999, 0xCC141B2C, LINE));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(40), dp(40));
        lp.topMargin = dp(4);
        lp.bottomMargin = dp(4);
        b.setLayoutParams(lp);
        b.setOnClickListener(click);
        return b;
    }

    int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    static String joinNonEmpty(String sep, String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p == null || p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(sep);
            sb.append(p);
        }
        return sb.toString();
    }

    /** Stream (live video) cameras first, dead ones last, stable within each group. */
    static void streamFirst(List<Camera> items) {
        Collections.sort(items, (a, b) -> a.dead != b.dead ? Boolean.compare(a.dead, b.dead)
                : Boolean.compare(b.hasStream(), a.hasStream()));
    }

    // ---------- data (shared with the web version) ----------
    void loadData() {
        io.execute(() -> {
            try {
                JSONObject idx = new JSONObject(fetchText(DATA_BASE + "index.json"));
                JSONArray chunks = idx.getJSONArray("chunks");
                List<Callable<List<Camera>>> jobs = new ArrayList<>();
                for (int i = 0; i < chunks.length(); i++) {
                    String chunk = chunks.getString(i);
                    jobs.add(() -> {
                        JSONArray arr = new JSONArray(fetchText(DATA_BASE + chunk));
                        List<Camera> out = new ArrayList<>(arr.length());
                        for (int j = 0; j < arr.length(); j++) {
                            JSONArray t = arr.getJSONArray(j);
                            Camera c = new Camera();
                            c.name = t.optString(0); c.lat = t.optDouble(1); c.lng = t.optDouble(2);
                            c.country = t.optString(3); c.city = t.optString(4); c.source = t.optString(5);
                            c.imageUrl = t.optString(6); c.streamUrl = t.optString(7);
                            c.type = t.optString(8); c.refreshSec = t.optInt(9, 60);
                            c.pageUrl = t.optString(10); c.region = t.optString(11);
                            c.approx = t.optInt(12) == 1;
                            c.buildSearchKey();
                            out.add(c);
                        }
                        return out;
                    });
                }
                List<Camera> all = new ArrayList<>();
                int failed = 0;
                // pool has 4 threads; this task blocks one, the rest fetch chunks in parallel
                for (Future<List<Camera>> f : io.invokeAll(jobs)) {
                    try { all.addAll(f.get()); } catch (Exception e) { failed++; }
                }
                if (all.isEmpty()) throw new Exception("no chunks loaded");
                final int failedChunks = failed;
                markDead(all);
                ui.post(() -> {
                    cameras.clear(); cameras.addAll(all);
                    byCountry.clear(); clusterCache.clear(); windyAsked.clear();
                    for (Camera c : all) byCountry.computeIfAbsent(c.country, k -> new ArrayList<>()).add(c);
                    dataNote = failedChunks > 0 ? " (חלק מהנתונים לא נטען)" : "";
                    paintStatus();
                    globe.invalidate();
                    String q = searchBox.getText().toString();
                    if (q.trim().length() >= 2) showSearch(q); else showCountry(country);
                    loadWindy("IL");
                });
            } catch (Exception e) {
                ui.post(() -> status.setText("המצלמות לא נטענו. בדקו את החיבור לאינטרנט והקישו כאן לניסיון נוסף."));
            }
        });
    }

    String dataNote = "";
    void paintStatus() {
        status.setText(String.format(Locale.US, "%,d מצלמות ציבוריות · %d מדינות",
                cameras.size(), byCountry.size()) + dataNote);
    }

    /** Cameras that failed the project's health check go last. Optional file. */
    static void markDead(List<Camera> all) {
        try {
            JSONObject health = new JSONObject(fetchText(SITE_BASE + "data/health.json"));
            JSONObject fails = health.getJSONObject("fails");
            if (fails.length() == 0) return;
            int strikes = health.optInt("strikes", 3);
            for (Camera c : all) c.dead = fails.optInt(c.key()) >= strikes;
        } catch (Exception ignored) {
            // without it every camera counts as alive
        }
    }

    /** Windy cameras of one country, asked once, like loadWindy() on the site. */
    void loadWindy(String code) {
        if (!WINDY_COUNTRIES.contains(code) || cameras.isEmpty() || !windyAsked.add(code)) return;
        io.execute(() -> {
            try {
                JSONArray arr = new JSONObject(fetchText(WINDY_PROXY + "/?countries=" + code, APP_ID))
                        .getJSONArray("cameras");
                List<Camera> found = new ArrayList<>();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.getJSONObject(i);
                    Camera c = new Camera();
                    c.name = o.optString("name"); c.lat = o.optDouble("lat"); c.lng = o.optDouble("lng");
                    c.country = o.optString("country", code); c.city = o.optString("city");
                    c.region = o.optString("region"); c.source = "windy";
                    c.imageUrl = o.optString("imageUrl"); c.streamUrl = "";
                    c.type = o.optString("type"); c.refreshSec = o.optInt("refreshSec", 300);
                    c.pageUrl = o.optString("pageUrl");
                    c.buildSearchKey();
                    if (c.hasImage()) found.add(c);
                }
                if (found.isEmpty()) return;
                ui.post(() -> {
                    cameras.addAll(found);
                    for (Camera c : found) byCountry.computeIfAbsent(c.country, k -> new ArrayList<>()).add(c);
                    clusterCache.clear();
                    paintStatus();
                    globe.invalidate();
                    // refresh only if this country's list is what is on screen
                    if (country.equals(code) && sectionTitle.getText().toString().equals(countryTitle(code)))
                        showCountry(code);
                });
            } catch (Exception e) {
                // an older proxy serves only Israel; a network error may be retried
                ui.post(() -> { if ("IL".equals(code)) windyAsked.remove(code); });
            }
        });
    }
    static String countryTitle(String code) { return "מצלמות · " + countryHe(code); }

    /**
     * World outline for the globe, from the same file the web version uses
     * (vendor/countries-110m.json, TopoJSON). Decoded by hand: delta arcs
     * plus the transform. If it fails, the globe keeps its graticule.
     */
    void loadLand() {
        io.execute(() -> {
            try {
                JSONObject topo = new JSONObject(fetchText(SITE_BASE + "vendor/countries-110m.json"));
                JSONObject transform = topo.getJSONObject("transform");
                JSONArray scale = transform.getJSONArray("scale");
                JSONArray translate = transform.getJSONArray("translate");
                double sx = scale.getDouble(0), sy = scale.getDouble(1);
                double tx = translate.getDouble(0), ty = translate.getDouble(1);
                JSONArray arcsJson = topo.getJSONArray("arcs");
                List<List<double[]>> arcs = new ArrayList<>(arcsJson.length());
                for (int i = 0; i < arcsJson.length(); i++) {
                    JSONArray arc = arcsJson.getJSONArray(i);
                    List<double[]> pts = new ArrayList<>(arc.length());
                    long x = 0, y = 0;
                    for (int j = 0; j < arc.length(); j++) {
                        JSONArray p = arc.getJSONArray(j);
                        x += p.getLong(0); y += p.getLong(1);
                        pts.add(new double[]{ty + y * sy, tx + x * sx}); // {lat, lng}
                    }
                    arcs.add(pts);
                }
                List<List<double[]>> rings = new ArrayList<>();
                JSONArray geoms = topo.getJSONObject("objects")
                        .getJSONObject("countries").getJSONArray("geometries");
                for (int i = 0; i < geoms.length(); i++) {
                    JSONObject g = geoms.getJSONObject(i);
                    JSONArray gArcs = g.getJSONArray("arcs");
                    if ("Polygon".equals(g.optString("type"))) {
                        addRings(rings, arcs, gArcs);
                    } else { // MultiPolygon: one more nesting level
                        for (int j = 0; j < gArcs.length(); j++)
                            addRings(rings, arcs, gArcs.getJSONArray(j));
                    }
                }
                if (!rings.isEmpty()) ui.post(() -> globe.setLand(rings));
            } catch (Exception ignored) {
                // graticule-only globe is the honest fallback
            }
        });
    }

    static void addRings(List<List<double[]>> rings, List<List<double[]>> arcs, JSONArray poly) throws Exception {
        for (int r = 0; r < poly.length(); r++) {
            JSONArray ringArcs = poly.getJSONArray(r);
            List<double[]> ring = new ArrayList<>();
            for (int a = 0; a < ringArcs.length(); a++) {
                int idx = ringArcs.getInt(a);
                List<double[]> arc = arcs.get(idx >= 0 ? idx : ~idx);
                if (idx >= 0) {
                    for (int j = ring.isEmpty() ? 0 : 1; j < arc.size(); j++) ring.add(arc.get(j));
                } else {
                    for (int j = arc.size() - (ring.isEmpty() ? 1 : 2); j >= 0; j--) ring.add(arc.get(j));
                }
            }
            if (ring.size() > 2) rings.add(ring);
        }
    }

    static String fetchText(String url) throws Exception { return fetchText(url, null); }

    static String fetchText(String url, String appId) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        if (appId != null) conn.setRequestProperty("X-LGC-App", appId);
        conn.setConnectTimeout(15000); conn.setReadTimeout(30000);
        try (BufferedReader r = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            return sb.toString();
        } finally { conn.disconnect(); }
    }

    // ---------- lists ----------
    void setShown(List<Camera> items, String title) {
        shown = items;
        sectionTitle.setText(title);
        sectionCount.setText(items.isEmpty() ? "" : items.size() + " מצלמות");
        adapter.clear();
        for (Camera c : items) adapter.add(c.name);
        adapter.notifyDataSetChanged();
        list.setSelection(0);
    }

    void showCountry(String code) {
        country = code;
        countryPill.setText(countryHe(code) + " ▾");
        List<Camera> here = new ArrayList<>(byCountry.getOrDefault(code, new ArrayList<>()));
        here.removeIf(c -> !c.usable());
        streamFirst(here);
        if (here.size() > 200) here = new ArrayList<>(here.subList(0, 200));
        setShown(here, countryTitle(code));
        boolean firstAsk = WINDY_COUNTRIES.contains(code) && !windyAsked.contains(code);
        loadWindy(code);
        if (here.isEmpty() && !cameras.isEmpty() && !firstAsk && !"IL".equals(code))
            Toast.makeText(this, "אין מצלמות מ" + countryHe(code) + " במאגר עדיין", Toast.LENGTH_SHORT).show();
    }

    void showSearch(String q) {
        q = q.trim().toLowerCase(Locale.ROOT);
        if (q.length() < 2) { showCountry(country); return; }
        List<Camera> out = new ArrayList<>();
        for (Camera c : cameras) {
            if (c.searchKey.contains(q) && c.usable()) {
                out.add(c);
                if (out.size() >= 2000) break;
            }
        }
        streamFirst(out);
        if (out.size() > 120) out = new ArrayList<>(out.subList(0, 120));
        setShown(out, "תוצאות חיפוש");
    }

    Set<String> favoriteIds() {
        return new HashSet<>(prefs.getStringSet("favorites", new HashSet<>()));
    }

    void showFavorites() {
        if (cameras.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        Set<String> favs = favoriteIds();
        List<Camera> out = new ArrayList<>();
        for (Camera c : cameras) if (favs.contains(c.id())) out.add(c);
        streamFirst(out);
        setShown(out, "מועדפים");
        if (out.isEmpty()) Toast.makeText(this, "עוד אין מועדפים. לחצו ☆ על מצלמה.", Toast.LENGTH_SHORT).show();
    }

    void showRecent() {
        if (cameras.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        List<Camera> out = new ArrayList<>();
        try {
            JSONArray ids = new JSONArray(prefs.getString("recentIds", "[]"));
            Map<String, Camera> byId = new HashMap<>();
            for (Camera c : cameras) byId.put(c.id(), c);
            for (int i = 0; i < ids.length(); i++) {
                Camera c = byId.get(ids.optString(i));
                if (c != null) out.add(c);
            }
        } catch (Exception ignored) {}
        setShown(out, "נצפו לאחרונה");
        if (out.isEmpty()) Toast.makeText(this, "עוד אין מצלמות שנצפו לאחרונה.", Toast.LENGTH_SHORT).show();
    }

    void surprise() { surprise(1); }

    /** Balanced between countries, like surprise() on the site. */
    void surprise(int tries) {
        boolean wantVideo = Math.random() < 0.6;
        Map<String, List<Camera>> groups = new HashMap<>();
        for (int pass = 0; pass < 2 && groups.isEmpty(); pass++) {
            for (Camera c : cameras) {
                if (!c.usable() || c.dead || (pass == 0 && c.hasStream() != wantVideo)) continue;
                groups.computeIfAbsent(c.country, k -> new ArrayList<>()).add(c);
            }
        }
        if (groups.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        double total = 0;
        for (List<Camera> g : groups.values()) total += Math.sqrt(g.size());
        double r = Math.random() * total;
        List<Camera> pool = null;
        for (List<Camera> g : groups.values()) {
            pool = g;
            r -= Math.sqrt(g.size());
            if (r <= 0) break;
        }
        openCamera(pool.get((int) (Math.random() * pool.size())), null, tries);
    }

    /** Up to 40 cameras around c, nearest first, starting with c itself. */
    List<Camera> around(Camera c) {
        double cos = Math.cos(Math.toRadians(c.lat));
        Map<Camera, Double> dist = new HashMap<>();
        for (Camera o : cameras) {
            if (!o.usable() || o.dead || o == c) continue;
            double dLng = ((o.lng - c.lng + 540) % 360 - 180) * cos, dLat = o.lat - c.lat;
            dist.put(o, dLat * dLat + dLng * dLng);
        }
        List<Camera> out = new ArrayList<>(dist.keySet());
        out.sort((a, b) -> Double.compare(dist.get(a), dist.get(b)));
        out = new ArrayList<>(out.subList(0, Math.min(39, out.size())));
        out.add(0, c);
        return out;
    }

    void stepCamera(Camera c, List<Camera> from, int d) {
        List<Camera> l = from != null && from.size() > 1 && from.contains(c) ? from : around(c);
        openCamera(l.get((l.indexOf(c) + d + l.size()) % l.size()), l, 0);
    }

    void rememberRecent(Camera c) {
        try {
            JSONArray ids = new JSONArray(prefs.getString("recentIds", "[]"));
            JSONArray out = new JSONArray();
            out.put(c.id());
            for (int i = 0; i < ids.length() && out.length() < 50; i++)
                if (!ids.optString(i).equals(c.id())) out.put(ids.optString(i));
            prefs.edit().putString("recentIds", out.toString()).apply();
        } catch (Exception ignored) {}
    }

    Button darkBtn(String label, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(14.5f);
        b.setTextColor(TEXT);
        b.setBackground(glass(12, RAISED, LINE));
        b.setOnClickListener(click);
        return b;
    }

    void pickCountry() {
        if (byCountry.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        List<String> codes = new ArrayList<>(byCountry.keySet());
        codes.sort((a, b) -> byCountry.get(b).size() - byCountry.get(a).size());
        String[] labels = new String[codes.size()];
        for (int i = 0; i < codes.size(); i++)
            labels[i] = countryHe(codes.get(i)) + " · "
                    + String.format(Locale.US, "%,d", byCountry.get(codes.get(i)).size()) + " מצלמות";
        new AlertDialog.Builder(this)
                .setTitle("בחירת מדינה")
                .setItems(labels, (d, which) -> {
                    String code = codes.get(which);
                    showCountry(code);
                    displayName.setText(countryHe(code));
                    List<Camera> here = byCountry.get(code);
                    if (here != null && !here.isEmpty()) {
                        double lat = 0, lng = 0;
                        for (Camera c : here) { lat += c.lat; lng += c.lng; }
                        globe.flyTo(lat / here.size(), lng / here.size(), 1.5);
                    }
                }).show();
    }

    // ---------- camera card ----------
    void openCamera(Camera c) { openCamera(c, new ArrayList<>(shown), 0); }

    /**
     * from: the list that next/previous walk through, null for the neighbours.
     * tries: above 0 for Surprise Me; a camera that fails is then replaced.
     */
    void openCamera(Camera c, List<Camera> from, int tries) {
        if (cameraDialog != null) cameraDialog.dismiss();
        if (tries == 0) rememberRecent(c);
        globe.setMarker(c.lat, c.lng);
        globe.flyTo(c.lat, c.lng, Math.max(globe.zoom, 1.7));

        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setBackground(glass(20, 0xF20F1422, LINE));
        box.setPadding(dp(16), dp(16), dp(16), dp(16));
        scroll.addView(box);

        // media frame with a state badge on top
        FrameLayout media = new FrameLayout(this);
        media.setBackground(glass(14, Color.BLACK, LINE));
        ImageView img = new ImageView(this);
        img.setScaleType(ImageView.ScaleType.CENTER_CROP);
        img.setVisibility(View.GONE);
        media.addView(img, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        TextView badge = text("מתחבר…", 12, TEXT, true);
        badge.setBackground(glass(999, 0xCC070A12, LINE));
        badge.setPadding(dp(10), dp(4), dp(10), dp(4));
        FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.gravity = Gravity.TOP | Gravity.START;
        blp.setMargins(dp(10), dp(10), dp(10), dp(10));
        media.addView(badge, blp);
        box.addView(media, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(landscape ? 170 : 215)));

        TextView name = text(c.name, 20, TEXT, true);
        name.setTypeface(Typeface.create("sans-serif-condensed", Typeface.BOLD));
        name.setPadding(0, dp(12), 0, dp(2));
        box.addView(name);
        TextView meta = text(joinNonEmpty(" · ", c.city, c.region, countryHe(c.country))
                + (c.approx ? " · מיקום משוער על המפה" : "")
                + "\nמקור: " + ("windy".equals(c.source)
                        ? "Webcams provided by windy.com, add a webcam" : c.source), 13.5f, MUTED, false);
        box.addView(meta);
        TextView state = text("", 13.5f, CAM, false);
        state.setPadding(0, dp(6), 0, 0);
        box.addView(state);

        Handler timer = new Handler(Looper.getMainLooper());
        boolean[] closed = {false};
        boolean[] imageBusy = {false};
        VideoView[] videoRef = {null};
        SimpleDateFormat clock = new SimpleDateFormat("HH:mm:ss", Locale.US);
        boolean[] worked = {false};
        Runnable onWorked = () -> {
            if (!worked[0] && tries > 0) rememberRecent(c);
            worked[0] = true;
        };
        // true if Surprise Me moved on to another camera
        Callable<Boolean> skipIfSurprise = () -> {
            if (worked[0] || tries == 0 || tries >= SURPRISE_TRIES) return false;
            Toast.makeText(this, "המצלמה לא עלתה, קופצים למצלמה אחרת…", Toast.LENGTH_SHORT).show();
            surprise(tries + 1);
            return true;
        };

        Runnable startImage = () -> {
            if (!c.hasImage()) {
                badge.setText("כבויה זמנית");
                badge.setTextColor(MUTED);
                state.setTextColor(MUTED);
                state.setText("אין תמונה זמינה למצלמה זו כרגע.");
                return;
            }
            img.setVisibility(View.VISIBLE);
            badge.setText("תמונה מתרעננת");
            badge.setTextColor(CAM);
            state.setTextColor(CAM);
            state.setText("טוען תמונה…");
            Runnable refresh = new Runnable() {
                @Override public void run() {
                    if (closed[0]) return;
                    if (!imageBusy[0]) {
                        imageBusy[0] = true;
                        loadImage(c.imageUrl, img,
                                () -> {
                                    imageBusy[0] = false;
                                    if (closed[0]) return;
                                    onWorked.run();
                                    state.setTextColor(CAM);
                                    state.setText("נטענה ב־" + clock.format(new Date())
                                            + " · נטענת שוב כל " + Math.max(10, c.refreshSec)
                                            + " שניות. שעת הצילום תלויה במפעיל.");
                                },
                                () -> {
                                    imageBusy[0] = false;
                                    if (!closed[0] && !skipped(skipIfSurprise)) {
                                        state.setTextColor(MUTED);
                                        state.setText("התמונה לא נטענה כרגע. ייתכן שהמצלמה כבויה זמנית, ננסה שוב.");
                                    }
                                });
                    }
                    timer.postDelayed(this, Math.max(10, c.refreshSec) * 1000L);
                }
            };
            refresh.run();
        };

        if (c.hasStream()) {
            VideoView video = new VideoView(this);
            videoRef[0] = video;
            media.addView(video, 0, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            badge.setText("מתחבר לזרם…");
            badge.setTextColor(TEXT);
            state.setTextColor(MUTED);
            state.setText("מתחבר לזרם הווידאו מהמפעיל…");
            video.setOnPreparedListener(mp -> {
                if (closed[0] || videoRef[0] != video) return;
                onWorked.run();
                mp.setLooping(true); // short operator clips loop; HLS ignores the harm
                video.start();
                badge.setText("● LIVE · וידאו חי");
                badge.setTextColor(0xFFFFFFFF);
                badge.setBackground(glass(999, 0xE6C62828, 0xFFFF4D4D));
                state.setTextColor(ONAIR);
                state.setText("זרם וידאו חי ישירות מהמפעיל.");
            });
            Runnable videoFailed = () -> {
                if (closed[0] || videoRef[0] != video) return;
                videoRef[0] = null;
                video.stopPlayback();
                media.removeView(video);
                badge.setBackground(glass(999, 0xCC070A12, LINE));
                if (c.hasImage()) {
                    state.setText("הזרם לא עלה כרגע, מוצגת תמונה מתרעננת.");
                    startImage.run();
                } else if (!skipped(skipIfSurprise)) {
                    badge.setText("כבויה זמנית");
                    badge.setTextColor(MUTED);
                    state.setTextColor(MUTED);
                    state.setText("הזרם לא עלה כרגע. ייתכן שהמצלמה כבויה זמנית.");
                }
            };
            // posted: the listener runs inside the VideoView that is being removed
            video.setOnErrorListener((mp, what, extra) -> { timer.post(videoFailed); return true; });
            timer.postDelayed(() -> { if (!worked[0]) videoFailed.run(); }, STREAM_TIMEOUT_MS);
            video.setVideoURI(Uri.parse(c.streamUrl));
            video.requestFocus();
            video.start();
        } else {
            startImage.run();
        }

        // previous / share / next
        LinearLayout steps = new LinearLayout(this);
        steps.setOrientation(LinearLayout.HORIZONTAL);
        steps.setPadding(0, dp(12), 0, 0);
        Button[] stepBtns = {
                darkBtn("→ הקודמת", v -> stepCamera(c, from, -1)),
                darkBtn("שיתוף", v -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND)
                        .setType("text/plain").putExtra(Intent.EXTRA_TEXT, c.name + "\n" + c.link()), "שיתוף"))),
                darkBtn("הבאה ←", v -> stepCamera(c, from, 1))};
        for (int i = 0; i < stepBtns.length; i++) {
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, dp(44), 1f);
            if (i < stepBtns.length - 1) p.setMarginEnd(dp(8));
            steps.addView(stepBtns[i], p);
        }
        box.addView(steps);

        // actions: favorite / source / close
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(14), 0, 0);
        Button favBtn = new Button(this);
        favBtn.setAllCaps(false);
        favBtn.setTextSize(14.5f);
        favBtn.setTypeface(Typeface.DEFAULT_BOLD);
        Runnable paintFav = () -> {
            boolean fav = favoriteIds().contains(c.id());
            favBtn.setText(fav ? "★ במועדפים" : "☆ הוספה למועדפים");
            favBtn.setTextColor(fav ? ACCENT_INK : TEXT);
            favBtn.setBackground(glass(12, fav ? ACCENT : RAISED, fav ? ACCENT : LINE));
        };
        paintFav.run();
        favBtn.setOnClickListener(v -> {
            Set<String> favs = favoriteIds();
            if (favs.contains(c.id())) favs.remove(c.id()); else favs.add(c.id());
            prefs.edit().putStringSet("favorites", favs).apply();
            paintFav.run();
            adapter.notifyDataSetChanged();
        });
        LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(0, dp(46), 1.2f);
        flp.setMarginEnd(dp(8));
        actions.addView(favBtn, flp);
        if (c.pageUrl != null && !c.pageUrl.isEmpty()) {
            Button srcBtn = new Button(this);
            srcBtn.setText("מקור ↗");
            srcBtn.setAllCaps(false);
            srcBtn.setTextSize(14.5f);
            srcBtn.setTextColor(TEXT);
            srcBtn.setBackground(glass(12, RAISED, LINE));
            srcBtn.setOnClickListener(v -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(c.pageUrl))); }
                catch (Exception ignored) {}
            });
            LinearLayout.LayoutParams slp2 = new LinearLayout.LayoutParams(0, dp(46), 0.8f);
            slp2.setMarginEnd(dp(8));
            actions.addView(srcBtn, slp2);
        }
        Button closeBtn = new Button(this);
        closeBtn.setText("סגירה");
        closeBtn.setAllCaps(false);
        closeBtn.setTextSize(14.5f);
        closeBtn.setTextColor(MUTED);
        closeBtn.setBackground(glass(12, RAISED, LINE));
        LinearLayout.LayoutParams clp2 = new LinearLayout.LayoutParams(0, dp(46), 0.8f);
        actions.addView(closeBtn, clp2);
        box.addView(actions);

        AlertDialog dialog = new AlertDialog.Builder(this).setView(scroll).create();
        cameraDialog = dialog;
        closeBtn.setOnClickListener(v -> dialog.dismiss());
        dialog.setOnDismissListener(d -> {
            closed[0] = true;
            timer.removeCallbacksAndMessages(null);
            if (videoRef[0] != null) videoRef[0].stopPlayback();
            if (cameraDialog == dialog) cameraDialog = null;
        });
        dialog.show();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            dialog.getWindow().setLayout(
                    (int) (getResources().getDisplayMetrics().widthPixels * 0.94),
                    ViewGroup.LayoutParams.WRAP_CONTENT);
        }
    }

    static boolean skipped(Callable<Boolean> skip) {
        try { return skip.call(); } catch (Exception e) { return false; }
    }

    void loadImage(String url, ImageView img, Runnable onOk, Runnable onFail) {
        io.execute(() -> {
            try {
                String sep = url.contains("?") ? "&" : "?";
                HttpURLConnection conn = (HttpURLConnection) new URL(
                        url + sep + "_t=" + System.currentTimeMillis()).openConnection();
                conn.setConnectTimeout(10000); conn.setReadTimeout(15000);
                conn.setRequestProperty("User-Agent",
                        "Mozilla/5.0 (Android) LiveGlobeCameras/0.1");
                byte[] bytes;
                try (InputStream in = conn.getInputStream()) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] tmp = new byte[16384];
                    int n;
                    while ((n = in.read(tmp)) != -1) buf.write(tmp, 0, n);
                    bytes = buf.toByteArray();
                } finally { conn.disconnect(); }
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = 1;
                while (bounds.outWidth / opts.inSampleSize > 1280) opts.inSampleSize *= 2;
                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                ui.post(() -> {
                    if (bmp != null) { img.setImageBitmap(bmp); onOk.run(); }
                    else onFail.run();
                });
            } catch (Exception e) {
                ui.post(onFail);
            }
        });
    }

    // ---------- native globe ----------
    class GlobeView extends View {
        double centerLat = 31.05, centerLng = 34.85, zoom = 1.0;
        double markerLat = 31.05, markerLng = 34.85; // Israel, like live-globe
        float lastX, lastY, lastR = 1;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        final ScaleGestureDetector scaler;
        float downX, downY;
        long downAt;
        boolean moved;
        VelocityTracker velocity;
        double flingLat, flingLng; // degrees per frame
        final Handler anim = new Handler(Looper.getMainLooper());
        // last drawn clusters: {x, y, radius, count, lat, lng}
        final List<double[]> drawnClusters = new ArrayList<>();
        volatile List<List<double[]>> land; // rings of {lat, lng}, null until loaded
        Path landFill, landOutline;
        String landKey = "";
        final float[][] stars = new float[170][3]; // x, y (0..1), size

        GlobeView() {
            super(MainActivity.this);
            setBackgroundColor(Color.TRANSPARENT);
            Random rnd = new Random(42);
            for (int i = 0; i < stars.length; i++) {
                stars[i][0] = rnd.nextFloat();
                stars[i][1] = rnd.nextFloat();
                stars[i][2] = 0.6f + rnd.nextFloat() * 1.5f;
            }
            scaler = new ScaleGestureDetector(MainActivity.this,
                    new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                        @Override public boolean onScale(ScaleGestureDetector d) {
                            zoom = Math.max(0.7, Math.min(6.0, zoom * d.getScaleFactor()));
                            invalidate();
                            return true;
                        }
                    });
        }

        void setLand(List<List<double[]>> rings) { land = rings; invalidate(); }
        void setMarker(double lat, double lng) { markerLat = lat; markerLng = lng; }
        void resetView() { setMarker(31.05, 34.85); flyTo(31.05, 34.85, 1.0); }
        void zoomBy(double factor) {
            zoom = Math.max(0.7, Math.min(6.0, zoom * factor));
            invalidate();
        }
        void stopAnimations() { anim.removeCallbacksAndMessages(null); }

        /** Smooth flight to a point, shortest way around the lng wrap. */
        void flyTo(double lat, double lng, double targetZoom) {
            anim.removeCallbacksAndMessages(null);
            flingLat = flingLng = 0;
            final double fromLat = centerLat, fromZoom = zoom;
            double dLng = ((lng - centerLng + 540) % 360) - 180;
            final double fromLng = centerLng, deltaLng = dLng;
            final long start = System.currentTimeMillis();
            final long dur = 700;
            Runnable step = new Runnable() {
                @Override public void run() {
                    float t = Math.min(1f, (System.currentTimeMillis() - start) / (float) dur);
                    float e = t < 0.5f ? 2 * t * t : 1 - (float) Math.pow(-2 * t + 2, 2) / 2;
                    centerLat = fromLat + (lat - fromLat) * e;
                    centerLng = fromLng + deltaLng * e;
                    zoom = fromZoom + (targetZoom - fromZoom) * e;
                    invalidate();
                    if (t < 1f) anim.postDelayed(this, 16);
                }
            };
            anim.post(step);
        }

        void startFling() {
            anim.removeCallbacksAndMessages(null);
            Runnable step = new Runnable() {
                @Override public void run() {
                    if (Math.abs(flingLat) < 0.005 && Math.abs(flingLng) < 0.005) return;
                    centerLat = Math.max(-80, Math.min(80, centerLat + flingLat));
                    centerLng += flingLng;
                    flingLat *= 0.94;
                    flingLng *= 0.94;
                    invalidate();
                    anim.postDelayed(this, 16);
                }
            };
            anim.post(step);
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            scaler.onTouchEvent(e);
            double degPerPx = 90.0 / Math.max(1, lastR);
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    anim.removeCallbacksAndMessages(null);
                    flingLat = flingLng = 0;
                    lastX = downX = e.getX(); lastY = downY = e.getY();
                    downAt = System.currentTimeMillis();
                    moved = false;
                    if (velocity != null) velocity.recycle();
                    velocity = VelocityTracker.obtain();
                    velocity.addMovement(e);
                    return true;
                case MotionEvent.ACTION_MOVE:
                    if (velocity != null) velocity.addMovement(e);
                    if (e.getPointerCount() > 1) { lastX = e.getX(); lastY = e.getY(); return true; }
                    if (Math.hypot(e.getX() - downX, e.getY() - downY) > dp(6)) moved = true;
                    centerLng -= (e.getX() - lastX) * degPerPx;
                    centerLat += (e.getY() - lastY) * degPerPx;
                    centerLat = Math.max(-80, Math.min(80, centerLat));
                    lastX = e.getX(); lastY = e.getY();
                    invalidate();
                    return true;
                case MotionEvent.ACTION_UP:
                    if (!moved && System.currentTimeMillis() - downAt < 350) {
                        onTap(e.getX(), e.getY());
                    } else if (velocity != null) {
                        velocity.computeCurrentVelocity(1000);
                        flingLng = -velocity.getXVelocity() * degPerPx / 60.0;
                        flingLat = velocity.getYVelocity() * degPerPx / 60.0;
                        if (Math.hypot(flingLat, flingLng) > 0.05) startFling();
                    }
                    if (velocity != null) { velocity.recycle(); velocity = null; }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    if (velocity != null) { velocity.recycle(); velocity = null; }
                    return true;
                default:
                    return true;
            }
        }

        void onTap(float x, float y) {
            double[] best = null;
            double bestDist = 1e9;
            for (double[] cl : drawnClusters) {
                double d = Math.hypot(x - cl[0], y - cl[1]);
                if (d < Math.max(dp(26), cl[2] + dp(10)) && d < bestDist) { best = cl; bestDist = d; }
            }
            if (best == null) return;
            if (best[3] <= 1) {
                Camera nearest = null;
                double nd = 1e9;
                for (Camera c : cameras) {
                    double d = Math.hypot(c.lat - best[4], c.lng - best[5]);
                    if (d < nd) { nd = d; nearest = c; }
                }
                if (nearest != null) openCamera(nearest);
            } else {
                setMarker(best[4], best[5]);
                flyTo(best[4], best[5], Math.min(6.0, zoom * 1.8));
            }
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth(), h = getHeight();
            float cx = w / 2f, cy = h / 2f;
            float r = Math.min(cx, cy) * 0.94f * (float) zoom;
            lastR = r;
            long now = System.currentTimeMillis();

            // starfield
            paint.setStyle(Paint.Style.FILL);
            paint.setShader(null);
            for (int i = 0; i < stars.length; i++) {
                float sx = stars[i][0] * w, sy = stars[i][1] * h;
                if (Math.hypot(sx - cx, sy - cy) < r + dp(6)) continue;
                int alpha = 60 + (int) (50 * (0.5 + 0.5 * Math.sin(now / 900.0 + i)));
                paint.setColor(Color.argb(alpha, 210, 225, 255));
                canvas.drawCircle(sx, sy, stars[i][2], paint);
            }

            // atmosphere glow, outside the limb
            paint.setStyle(Paint.Style.STROKE);
            for (int i = 5; i >= 1; i--) {
                paint.setColor(Color.argb(10 + (5 - i) * 9, 90, 150, 235));
                paint.setStrokeWidth(dp(2.2f));
                canvas.drawCircle(cx, cy, r + dp(i * 2.2f), paint);
            }

            // shaded sphere: light from the upper left
            paint.setStyle(Paint.Style.FILL);
            paint.setShader(new RadialGradient(
                    cx - r * 0.38f, cy - r * 0.42f, r * 1.55f,
                    new int[]{0xFF22355A, 0xFF12203A, 0xFF0A1322, 0xFF05090F},
                    new float[]{0f, 0.45f, 0.78f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(cx, cy, r, paint);
            paint.setShader(null);

            // everything on the sphere is clipped to the disc
            canvas.save();
            Path disc = new Path();
            disc.addCircle(cx, cy, r, Path.Direction.CW);
            canvas.clipPath(disc);

            // landmasses (when the outline has loaded)
            List<List<double[]>> rings = land;
            if (rings != null) {
                // cached: rebuilding 8k projected points every pulse frame
                // would waste battery while the globe sits still
                String key = Math.round(centerLat * 20) + ":" + Math.round(centerLng * 20)
                        + ":" + Math.round(zoom * 50) + ":" + (int) w + "x" + (int) h;
                if (!key.equals(landKey) || landFill == null) {
                    landKey = key;
                    landFill = new Path();
                    landOutline = new Path();
                    for (List<double[]> ring : rings) {
                        appendRing(landFill, ring, cx, cy, r, true);
                        appendRing(landOutline, ring, cx, cy, r, false);
                    }
                }
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(0xFF182A47);
                canvas.drawPath(landFill, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(0xFF3A5A8C);
                paint.setStrokeWidth(Math.max(1f, dp(0.7f)));
                canvas.drawPath(landOutline, paint);
            }

            // graticule, subtle
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(rings != null ? 0x1E4A6FA5 : 0xFF22345A);
            paint.setStrokeWidth(1f);
            for (int lon = -150; lon <= 180; lon += 30) drawMeridian(canvas, cx, cy, r, lon);
            for (int lat = -60; lat <= 60; lat += 30) drawParallel(canvas, cx, cy, r, lat);

            // terminator: night falls toward the lower right
            paint.setStyle(Paint.Style.FILL);
            paint.setShader(new LinearGradient(
                    cx - r * 0.55f, cy - r * 0.55f, cx + r * 0.95f, cy + r * 0.95f,
                    new int[]{0x00000000, 0x00000000, 0x59000000, 0xA6000000},
                    new float[]{0f, 0.52f, 0.82f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(cx, cy, r, paint);
            paint.setShader(null);

            // camera clusters on a coarse grid, same idea as the web globe.
            // Cached per grid size: re-clustering 46k cameras every frame
            // (each drag move) would jank; the cache clears on data load.
            double cellDeg = zoom > 4 ? 0.3 : zoom > 2.2 ? 1.5 : zoom > 1.4 ? 3 : 6;
            List<double[]> clusters = clusterCache.get(cellDeg);
            if (clusters == null) {
                Map<String, double[]> cells = new HashMap<>();
                for (Camera c : cameras) {
                    String key = (int) Math.floor(c.lat / cellDeg) + ":" + (int) Math.floor(c.lng / cellDeg);
                    double[] cell = cells.computeIfAbsent(key, k -> new double[]{0, 0, 0});
                    cell[0] += c.lat; cell[1] += c.lng; cell[2] += 1;
                }
                clusters = new ArrayList<>();
                for (double[] cell : cells.values())
                    clusters.add(new double[]{cell[0] / cell[2], cell[1] / cell[2], cell[2]});
                clusterCache.put(cellDeg, clusters);
            }
            drawnClusters.clear();
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTypeface(Typeface.DEFAULT_BOLD);
            for (double[] cell : clusters) {
                double[] p = project(cell[0], cell[1], cx, cy, r);
                if (p == null) continue;
                int n = (int) cell[2];
                if (n == 1) {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(0xE63DDBD9);
                    canvas.drawCircle((float) p[0], (float) p[1], dp(2.2f), paint);
                    drawnClusters.add(new double[]{p[0], p[1], dp(2.2f), n, cell[0], cell[1]});
                    continue;
                }
                // refined glass bubble, at most ~26dp across
                float rad = Math.min(dp(13), dp(8.5f) + (float) Math.log10(n) * dp(1.6f));
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(0xD90A1E26);
                canvas.drawCircle((float) p[0], (float) p[1], rad, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(0xCC3DDBD9);
                paint.setStrokeWidth(Math.max(1f, dp(0.9f)));
                canvas.drawCircle((float) p[0], (float) p[1], rad, paint);
                drawnClusters.add(new double[]{p[0], p[1], rad, n, cell[0], cell[1]});
                String label = n >= 10000 ? (n / 1000) + "k"
                        : n >= 1000 ? String.format(Locale.US, "%.1fk", n / 1000.0)
                        : String.valueOf(n);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(TEXT);
                paint.setTextSize(dp(label.length() > 3 ? 8.5f : 10f));
                canvas.drawText(label, (float) p[0],
                        (float) p[1] - (paint.descent() + paint.ascent()) / 2f, paint);
            }

            // red pulsing marker (selected camera / target point)
            double[] mp = project(markerLat, markerLng, cx, cy, r);
            if (mp != null) {
                float phase = (now % 1600) / 1600f;
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(Color.argb((int) (150 * (1 - phase)), 255, 77, 77));
                paint.setStrokeWidth(dp(1.6f));
                canvas.drawCircle((float) mp[0], (float) mp[1], dp(5) + phase * dp(13), paint);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(ONAIR);
                canvas.drawCircle((float) mp[0], (float) mp[1], dp(4.2f), paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(0xCCFFFFFF);
                paint.setStrokeWidth(Math.max(1f, dp(1f)));
                canvas.drawCircle((float) mp[0], (float) mp[1], dp(4.2f), paint);
            }
            canvas.restore();

            // crisp rim + lit arc on the upper-left limb
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(0xB35E8FD6);
            paint.setStrokeWidth(Math.max(1f, dp(1.2f)));
            canvas.drawCircle(cx, cy, r, paint);
            paint.setColor(0x99CFE4FF);
            paint.setStrokeWidth(dp(2f));
            canvas.drawArc(new RectF(cx - r, cy - r, cx + r, cy + r), 150, 105, false, paint);

            // keep the pulse and twinkle alive, gently, only while visible
            if (isShown()) postInvalidateDelayed(50);
        }

        /** Append one land ring to a path; back-side points break the line. */
        void appendRing(Path path, List<double[]> ring, float cx, float cy, float r, boolean close) {
            boolean pen = false;
            for (double[] pt : ring) {
                double[] p = project(pt[0], pt[1], cx, cy, r);
                if (p == null) { pen = false; continue; }
                if (!pen) { path.moveTo((float) p[0], (float) p[1]); pen = true; }
                else path.lineTo((float) p[0], (float) p[1]);
            }
            if (close && pen) path.close();
        }

        double[] project(double lat, double lng, float cx, float cy, float r) {
            double phi = Math.toRadians(lat), phi0 = Math.toRadians(centerLat);
            double dLam = Math.toRadians(lng - centerLng);
            double cosC = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
            if (cosC < 0.02) return null; // back side (small limb margin)
            double x = Math.cos(phi) * Math.sin(dLam);
            double y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLam);
            return new double[]{cx + r * x, cy - r * y};
        }

        void drawMeridian(Canvas canvas, float cx, float cy, float r, int lon) {
            double[] prev = null;
            for (int lat = -85; lat <= 85; lat += 5) {
                double[] p = project(lat, lon, cx, cy, r);
                if (p != null && prev != null)
                    canvas.drawLine((float) prev[0], (float) prev[1], (float) p[0], (float) p[1], paint);
                prev = p;
            }
        }

        void drawParallel(Canvas canvas, float cx, float cy, float r, int lat) {
            double[] prev = null;
            for (int lon = -180; lon <= 180; lon += 5) {
                double[] p = project(lat, lon, cx, cy, r);
                if (p != null && prev != null)
                    canvas.drawLine((float) prev[0], (float) prev[1], (float) p[0], (float) p[1], paint);
                prev = p;
            }
        }
    }
}
