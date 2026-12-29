package com.noetuc.liveglobecameras;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.HorizontalScrollView;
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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.Executors;

/**
 * גלובוס חי · מצלמות — native Android, cameras only.
 * Same design language as live-globe and the web version: night background,
 * amber accent, Hebrew RTL. Camera data is shared with the web version:
 * the app reads data/cameras/*.json from the GitHub Pages site, so one
 * data update reaches both. No WebView.
 */
public class MainActivity extends Activity {
    static final String DATA_BASE = "https://office212.github.io/live-globe-cameras/data/cameras/";
    static final int NIGHT = 0xFF070A12, SURFACE = 0xFF0F1422, RAISED = 0xFF1A2133;
    static final int TEXT = 0xFFF2EFE8, MUTED = 0xFF8C93A6, ACCENT = 0xFFFFB547, CAM = 0xFF2DD4BF;

    static class Camera {
        String name, country, city, source, imageUrl, streamUrl, type, pageUrl, region;
        double lat, lng;
        int refreshSec;
        String searchKey = "";
        String id() { return source + ":" + lat + "," + lng + ":" + name; }
        boolean usable() { return !imageUrl.isEmpty() || !streamUrl.isEmpty(); }
    }

    final List<Camera> cameras = new ArrayList<>();
    final Map<String, List<Camera>> byCountry = new HashMap<>();
    final ExecutorService io = Executors.newFixedThreadPool(4);
    final Handler ui = new Handler(Looper.getMainLooper());
    GlobeView globe;
    TextView status;
    ListView list;
    ArrayAdapter<String> adapter;
    List<Camera> shown = new ArrayList<>();
    String country = "US";
    EditText searchBox;
    final Map<Double, List<double[]>> clusterCache = new HashMap<>();
    SharedPreferences prefs;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("lgc", MODE_PRIVATE);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(NIGHT);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        TextView title = new TextView(this);
        title.setText("🔴 גלובוס חי · מצלמות");
        title.setTextColor(TEXT); title.setTextSize(24);
        title.setPadding(36, 28, 36, 4);
        root.addView(title);

        status = new TextView(this);
        status.setText("המצלמות נטענות…");
        status.setTextColor(MUTED); status.setTextSize(14);
        status.setPadding(36, 0, 36, 8);
        status.setOnClickListener(v -> { if (cameras.isEmpty()) { status.setText("המצלמות נטענות…"); loadData(); } });
        root.addView(status);

        globe = new GlobeView();
        boolean landscape = getResources().getConfiguration().orientation
                == android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        root.addView(globe, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(landscape ? 220 : 380)));

        EditText search = searchBox = new EditText(this);
        search.setHint("חיפוש מצלמה או עיר…  Search camera or city");
        search.setTextColor(TEXT); search.setHintTextColor(MUTED);
        search.setBackgroundColor(SURFACE);
        search.setPadding(32, 24, 32, 24);
        root.addView(search);
        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) { showSearch(s.toString()); }
            public void afterTextChanged(Editable s) {}
        });

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        row.addView(chip("⭐ מועדפים", v -> showFavorites()));
        row.addView(chip("🕘 אחרונים", v -> showRecent()));
        row.addView(chip("🎲 הפתיעו אותי", v -> surprise()));
        row.addView(chip("🌍 כל המדינות", v -> pickCountry()));
        HorizontalScrollView chipsScroll = new HorizontalScrollView(this);
        chipsScroll.setHorizontalScrollBarEnabled(false);
        chipsScroll.addView(row);
        root.addView(chipsScroll);

        list = new ListView(this);
        list.setBackgroundColor(NIGHT);
        adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_2,
                android.R.id.text1, new ArrayList<>()) {
            @Override public View getView(int pos, View convert, ViewGroup parent) {
                View v = super.getView(pos, convert, parent);
                ((TextView) v.findViewById(android.R.id.text1)).setTextColor(TEXT);
                ((TextView) v.findViewById(android.R.id.text2)).setTextColor(MUTED);
                if (pos >= shown.size()) return v;
                Camera c = shown.get(pos);
                ((TextView) v.findViewById(android.R.id.text1)).setText(c.name);
                ((TextView) v.findViewById(android.R.id.text2)).setText(
                        joinNonEmpty(" · ", c.city, c.region, c.country));
                return v;
            }
        };
        list.setAdapter(adapter);
        list.setOnItemClickListener((p, v, pos, id) -> openCamera(shown.get(pos)));
        root.addView(list, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        setContentView(root);
        loadData();
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }

    Button chip(String label, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(label); b.setTextColor(TEXT);
        b.setBackgroundColor(RAISED);
        b.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(8, 12, 8, 12);
        b.setLayoutParams(lp);
        return b;
    }

    int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }

    static String joinNonEmpty(String sep, String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p == null || p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(sep);
            sb.append(p);
        }
        return sb.toString();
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
                            c.searchKey = (c.name + " " + c.city + " " + c.region + " " + c.country)
                                    .toLowerCase(Locale.ROOT);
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
                ui.post(() -> {
                    cameras.clear(); cameras.addAll(all);
                    byCountry.clear(); clusterCache.clear();
                    for (Camera c : all) byCountry.computeIfAbsent(c.country, k -> new ArrayList<>()).add(c);
                    status.setText(String.format(Locale.US, "%,d מצלמות ציבוריות · %d מדינות",
                            cameras.size(), byCountry.size())
                            + (failedChunks > 0 ? " (חלק מהנתונים לא נטען)" : ""));
                    globe.invalidate();
                    String q = searchBox.getText().toString();
                    if (q.trim().length() >= 2) showSearch(q); else showCountry(country);
                });
            } catch (Exception e) {
                ui.post(() -> status.setText("המצלמות לא נטענו. בדקו את החיבור לאינטרנט והקישו כאן לניסיון נוסף."));
            }
        });
    }

    static String fetchText(String url) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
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
    void setShown(List<Camera> items) {
        shown = items;
        adapter.clear();
        for (Camera c : items) adapter.add(c.name);
        adapter.notifyDataSetChanged();
    }

    void showCountry(String code) {
        country = code;
        List<Camera> here = byCountry.getOrDefault(code, new ArrayList<>());
        List<Camera> withImg = new ArrayList<>();
        for (Camera c : here) if (c.usable() && withImg.size() < 200) withImg.add(c);
        setShown(withImg);
        if (withImg.isEmpty() && !cameras.isEmpty())
            Toast.makeText(this, "אין מצלמות מ" + code + " במאגר עדיין", Toast.LENGTH_SHORT).show();
    }

    void showSearch(String q) {
        q = q.trim().toLowerCase(Locale.ROOT);
        if (q.length() < 2) { showCountry(country); return; }
        List<Camera> out = new ArrayList<>();
        for (Camera c : cameras) {
            if (c.searchKey.contains(q) && c.usable()) {
                out.add(c);
                if (out.size() >= 100) break;
            }
        }
        setShown(out);
    }

    Set<String> favoriteIds() {
        return new HashSet<>(prefs.getStringSet("favorites", new HashSet<>()));
    }

    void showFavorites() {
        if (cameras.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        Set<String> favs = favoriteIds();
        List<Camera> out = new ArrayList<>();
        for (Camera c : cameras) if (favs.contains(c.id())) out.add(c);
        setShown(out);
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
        setShown(out);
        if (out.isEmpty()) Toast.makeText(this, "עוד אין מצלמות שנצפו לאחרונה.", Toast.LENGTH_SHORT).show();
    }

    void surprise() {
        List<Camera> withImg = new ArrayList<>();
        for (Camera c : cameras) if (c.usable()) withImg.add(c);
        if (withImg.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        openCamera(withImg.get((int) (Math.random() * withImg.size())));
    }

    void pickCountry() {
        if (byCountry.isEmpty()) { Toast.makeText(this, "המצלמות עוד נטענות…", Toast.LENGTH_SHORT).show(); return; }
        List<String> codes = new ArrayList<>(byCountry.keySet());
        codes.sort((a, b) -> byCountry.get(b).size() - byCountry.get(a).size());
        String[] labels = new String[codes.size()];
        for (int i = 0; i < codes.size(); i++)
            labels[i] = codes.get(i) + " · " + byCountry.get(codes.get(i)).size() + " מצלמות";
        new AlertDialog.Builder(this)
                .setTitle("בחירת מדינה")
                .setItems(labels, (d, which) -> {
                    showCountry(codes.get(which));
                    List<Camera> here = byCountry.get(codes.get(which));
                    if (!here.isEmpty()) globe.flyTo(here.get(0).lat, here.get(0).lng);
                }).show();
    }

    // ---------- camera card ----------
    void openCamera(Camera c) {
        try {
            JSONArray ids = new JSONArray(prefs.getString("recentIds", "[]"));
            JSONArray out = new JSONArray();
            out.put(c.id());
            for (int i = 0; i < ids.length() && out.length() < 50; i++)
                if (!ids.optString(i).equals(c.id())) out.put(ids.optString(i));
            prefs.edit().putString("recentIds", out.toString()).apply();
        } catch (Exception ignored) {}

        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(SURFACE);
        box.setPadding(32, 24, 32, 24);
        scroll.addView(box);

        boolean hasStream = c.streamUrl != null && !c.streamUrl.isEmpty();
        boolean hasImage = c.imageUrl != null && !c.imageUrl.isEmpty();
        ImageView img = new ImageView(this);
        img.setAdjustViewBounds(true);
        img.setBackgroundColor(Color.BLACK);
        TextView meta = new TextView(this);
        meta.setTextColor(MUTED); meta.setTextSize(14);
        String baseMeta = joinNonEmpty(" · ", c.city, c.region, c.country)
                + "\nמקור: " + c.source + (hasStream ? "\nזרם וידאו חי מהמפעיל." : "");
        meta.setText(baseMeta);
        Handler timer = new Handler(Looper.getMainLooper());
        boolean[] closed = {false};
        boolean[] imageBusy = {false};
        VideoView[] videoRef = {null};

        Runnable startImage = () -> {
            if (!hasImage) { meta.setText(baseMeta + "\nאין תמונה זמינה למצלמה זו כרגע."); return; }
            if (img.getParent() == null)
                box.addView(img, 0, new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, dp(240)));
            Runnable refresh = new Runnable() {
                @Override public void run() {
                    if (closed[0]) return;
                    if (!imageBusy[0]) {
                        imageBusy[0] = true;
                        loadImage(c.imageUrl, img, meta, baseMeta, closed,
                                () -> imageBusy[0] = false);
                    }
                    timer.postDelayed(this, Math.max(10, c.refreshSec) * 1000L);
                }
            };
            refresh.run();
        };

        if (hasStream) {
            VideoView video = new VideoView(this);
            videoRef[0] = video;
            box.addView(video, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(240)));
            video.setVideoURI(Uri.parse(c.streamUrl));
            video.setOnErrorListener((mp, what, extra) -> {
                if (closed[0]) return true;
                box.removeView(video);
                meta.setText(baseMeta + "\nהזרם לא עלה כרגע."
                        + (hasImage ? " מוצגת תמונה מתעדכנת." : ""));
                if (hasImage) startImage.run();
                return true;
            });
            video.start();
        } else {
            startImage.run();
        }
        box.addView(meta);

        boolean fav = favoriteIds().contains(c.id());
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(c.name)
                .setView(scroll)
                .setPositiveButton(fav ? "★ במועדפים" : "☆ הוספה למועדפים", (d, w) -> {
                    Set<String> favs = favoriteIds();
                    if (favs.contains(c.id())) favs.remove(c.id()); else favs.add(c.id());
                    prefs.edit().putStringSet("favorites", favs).apply();
                })
                .setNegativeButton("סגירה", null)
                .create();
        dialog.setOnDismissListener(d -> {
            closed[0] = true;
            timer.removeCallbacksAndMessages(null);
            if (videoRef[0] != null) videoRef[0].stopPlayback();
        });
        dialog.show();
    }

    void loadImage(String url, ImageView img, TextView meta, String baseMeta,
                   boolean[] closed, Runnable done) {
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
                    done.run();
                    if (closed[0]) return;
                    if (bmp != null) { img.setImageBitmap(bmp); meta.setText(baseMeta); }
                    else meta.setText(baseMeta + "\nהתמונה לא נטענה כרגע.");
                });
            } catch (Exception e) {
                ui.post(() -> {
                    done.run();
                    if (!closed[0]) meta.setText(baseMeta
                            + "\nהתמונה לא נטענה כרגע. ייתכן שהמצלמה כבויה זמנית.");
                });
            }
        });
    }

    // ---------- native globe ----------
    class GlobeView extends View {
        double centerLat = 31.05, centerLng = 34.85, zoom = 1.0;
        float lastX, lastY;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        final ScaleGestureDetector scaler;
        float downX, downY;
        long downAt;
        // last drawn clusters: {x, y, radius, count, lat, lng}
        final List<double[]> drawnClusters = new ArrayList<>();

        GlobeView() {
            super(MainActivity.this);
            setBackgroundColor(NIGHT);
            scaler = new ScaleGestureDetector(MainActivity.this,
                    new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                        @Override public boolean onScale(ScaleGestureDetector d) {
                            zoom = Math.max(0.7, Math.min(6.0, zoom * d.getScaleFactor()));
                            invalidate();
                            return true;
                        }
                    });
        }

        void flyTo(double lat, double lng) { centerLat = lat; centerLng = lng; zoom = 1.6; invalidate(); }

        @Override public boolean onTouchEvent(MotionEvent e) {
            scaler.onTouchEvent(e);
            if (e.getPointerCount() > 1) { lastX = e.getX(); lastY = e.getY(); return true; }
            if (e.getAction() == MotionEvent.ACTION_DOWN) {
                lastX = downX = e.getX(); lastY = downY = e.getY();
                downAt = System.currentTimeMillis();
                return true;
            }
            if (e.getAction() == MotionEvent.ACTION_UP
                    && System.currentTimeMillis() - downAt < 300
                    && Math.hypot(e.getX() - downX, e.getY() - downY) < 24) {
                onTap(e.getX(), e.getY());
                return true;
            }
            if (e.getAction() == MotionEvent.ACTION_MOVE) {
                centerLng -= (e.getX() - lastX) * 0.25 / zoom;
                centerLat += (e.getY() - lastY) * 0.25 / zoom;
                centerLat = Math.max(-80, Math.min(80, centerLat));
                lastX = e.getX(); lastY = e.getY();
                invalidate();
                return true;
            }
            return super.onTouchEvent(e);
        }


        void onTap(float x, float y) {
            double[] best = null;
            double bestDist = 1e9;
            for (double[] cl : drawnClusters) {
                double d = Math.hypot(x - cl[0], y - cl[1]);
                if (d < Math.max(48, cl[2] + 16) && d < bestDist) { best = cl; bestDist = d; }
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
                centerLat = best[4]; centerLng = best[5];
                zoom = Math.min(6.0, zoom * 1.8);
                invalidate();
            }
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float cx = getWidth() / 2f, cy = getHeight() / 2f;
            float r = Math.min(cx, cy) * 0.92f * (float) zoom;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(0xFF0B1220);
            canvas.drawCircle(cx, cy, r, paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(0xFF2A3B5F); paint.setStrokeWidth(2);
            canvas.drawCircle(cx, cy, r, paint);
            // graticule
            paint.setColor(0xFF1B2742); paint.setStrokeWidth(1);
            for (int lon = -150; lon <= 180; lon += 30) drawMeridian(canvas, cx, cy, r, lon);
            for (int lat = -60; lat <= 60; lat += 30) drawParallel(canvas, cx, cy, r, lat);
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
            for (double[] cell : clusters) {
                double[] p = project(cell[0], cell[1], cx, cy, r);
                if (p == null) continue;
                int n = (int) cell[2];
                float rad = n == 1 ? 4f : Math.min(26f, 9f + (float) Math.log10(n) * 7f);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(0xCC0F3D38);
                canvas.drawCircle((float) p[0], (float) p[1], rad, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(CAM); paint.setStrokeWidth(1.5f);
                canvas.drawCircle((float) p[0], (float) p[1], rad, paint);
                drawnClusters.add(new double[]{p[0], p[1], rad, n, cell[0], cell[1]});
                if (n > 1) {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(TEXT); paint.setTextSize(24);
                    paint.setTextAlign(Paint.Align.CENTER);
                    canvas.drawText(String.valueOf(n), (float) p[0], (float) p[1] + 8, paint);
                }
            }
            // selected country marker
            List<Camera> here = byCountry.get(country);
            if (here != null && !here.isEmpty()) {
                double[] p = project(here.get(0).lat, here.get(0).lng, cx, cy, r);
                if (p != null) {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(ACCENT);
                    canvas.drawCircle((float) p[0], (float) p[1], 7, paint);
                }
            }
        }

        double[] project(double lat, double lng, float cx, float cy, float r) {
            double phi = Math.toRadians(lat), phi0 = Math.toRadians(centerLat);
            double dLam = Math.toRadians(lng - centerLng);
            double cosC = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
            if (cosC < 0) return null; // back side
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
