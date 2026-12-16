package com.filmwork.app;

import android.app.Activity;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;

public final class MainActivity extends Activity {
  private static final long MIN_SPLASH_MS = 900;
  private static final long MAX_SPLASH_MS = 3500;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private WebView webView;
  private View splash;
  private String appHost;
  private long splashStarted;
  private boolean splashDismissed;
  private boolean playerOpen;
  private boolean crashReportShown;
  private AppUpdater updater;
  private SystemBarGradientView topBarGradient;
  private SystemBarGradientView bottomBarGradient;
  // Android WebView does not reliably populate CSS env(safe-area-inset-*) on
  // edge-to-edge windows. Keep the real system-bar insets in CSS px and expose
  // them to the page so its header and dock stop underneath the system icons.
  private int safeTopCssPx;
  private int safeBottomCssPx;
  private int safeLeftCssPx;
  private int safeRightCssPx;
  private int injectedSafeTopCssPx = Integer.MIN_VALUE;
  private int injectedSafeBottomCssPx = Integer.MIN_VALUE;
  private int injectedSafeLeftCssPx = Integer.MIN_VALUE;
  private int injectedSafeRightCssPx = Integer.MIN_VALUE;
  private final Runnable dismissSplash = () -> {
    if (splashDismissed || splash == null) return;
    splashDismissed = true;
    splash.animate().alpha(0f).setDuration(200).withEndAction(() -> splash.setVisibility(View.GONE)).start();
  };

  @SuppressWarnings("deprecation")
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    getWindow().setNavigationBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= 29) {
      // Android otherwise draws its own contrast scrim over the transparent
      // bars, which becomes a second dark band beneath our gradients.
      getWindow().setStatusBarContrastEnforced(false);
      getWindow().setNavigationBarContrastEnforced(false);
    }
    if (Build.VERSION.SDK_INT >= 28) {
      getWindow().setNavigationBarDividerColor(Color.TRANSPARENT);
      WindowManager.LayoutParams attrs = getWindow().getAttributes();
      attrs.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
          ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
          : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
      getWindow().setAttributes(attrs);
    }
    applyGlassBars(getWindow());
    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    if (Build.VERSION.SDK_INT < 30) {
      getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(Color.rgb(8, 8, 13));
    FrameLayout content = new FrameLayout(this);
    root.addView(content, new FrameLayout.LayoutParams(-1, -1));
    // Native Views own the system-bar edge gradients: they sit above the
    // scrollable WebView, stay pinned to the physical display edges, and never
    // consume touches. CSS continues to own the page's own header and dock.
    topBarGradient = new SystemBarGradientView(this, true);
    bottomBarGradient = new SystemBarGradientView(this, false);
    root.addView(topBarGradient, new FrameLayout.LayoutParams(-1, dp(76), Gravity.TOP));
    root.addView(bottomBarGradient, new FrameLayout.LayoutParams(-1, dp(120), Gravity.BOTTOM));

    ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
      int barsType = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
      Insets visibleBars = insets.getInsets(barsType);
      Insets stableBars = insets.getInsetsIgnoringVisibility(barsType);
      Insets safe = Insets.max(visibleBars, stableBars);
      Insets navigation = Insets.max(
          insets.getInsets(WindowInsetsCompat.Type.navigationBars()),
          insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()));
      Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
      float density = getResources().getDisplayMetrics().density;
      int keyboard = Math.max(0, ime.bottom - navigation.bottom);
      boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
          || ime.bottom > navigation.bottom + dp(80) || keyboard > 0;

      safeLeftCssPx = Math.round(safe.left / density);
      safeTopCssPx = Math.round(safe.top / density);
      safeRightCssPx = Math.round(safe.right / density);
      safeBottomCssPx = Math.round(navigation.bottom / density);

      // Keep the WebView edge-to-edge; only landscape cutout sides and the IME
      // receive layout padding. Status/navigation insets are used by the native
      // gradients and exposed to CSS for its own controls, but are not consumed.
      content.setPadding(safe.left, 0, safe.right, keyboard);
      updateGradientInsets(safe.top, navigation.bottom, imeVisible);
      applySafeAreaToWebView();
      return insets;
    });

    appHost = Uri.parse(BuildConfig.APP_URL).getHost();
    webView = new WebView(this);
    webView.setBackgroundColor(Color.rgb(8, 8, 13));
    webView.getSettings().setUserAgentString(webView.getSettings().getUserAgentString() + " VizostenAndroid/1.14");
    webView.getSettings().setJavaScriptEnabled(true);
    webView.getSettings().setDomStorageEnabled(true);
    webView.getSettings().setAllowFileAccess(false);
    webView.getSettings().setAllowContentAccess(false);
    // The site is a PWA shell; the WebView cache speeds up a cold start, but a
    // stale HTML/CSS pair is exactly how a fixed layout looks unfixed. The server
    // sends Cache-Control: no-store for index.html and versioned query strings for
    // the assets, so the normal cache policy is safe here.
    webView.getSettings().setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
    webView.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    if (Build.VERSION.SDK_INT >= 26) webView.getSettings().setSafeBrowsingEnabled(true);
    PlayerDiagnostics.mark(this, "WEBVIEW_READY");
    updater = new AppUpdater(this);
    installPlayerBridge();
    webView.setWebChromeClient(new WebChromeClient());
    webView.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if ("https".equalsIgnoreCase(uri.getScheme()) && appHost.equalsIgnoreCase(uri.getHost())) return false;
        if ("https".equalsIgnoreCase(uri.getScheme())) startActivity(new Intent(Intent.ACTION_VIEW, uri));
        return true;
      }
      @Override public void onPageFinished(WebView view, String url) {
        injectedSafeTopCssPx = injectedSafeBottomCssPx = Integer.MIN_VALUE;
        injectedSafeLeftCssPx = injectedSafeRightCssPx = Integer.MIN_VALUE;
        applySafeAreaToWebView();
        if (!splashDismissed) {
          handler.removeCallbacks(dismissSplash);
          handler.postDelayed(dismissSplash, Math.max(0, MIN_SPLASH_MS - (SystemClock.uptimeMillis() - splashStarted)));
        }
      }
    });
    content.addView(webView, new FrameLayout.LayoutParams(-1, -1));
    // The diagnostics chip used to float over the page, permanently on top of a
    // poster. A Telegram-like app has no debug chrome on screen: the report moved
    // to a long-press on the header brand, which the page reports to us.
    splash = createSplash();
    // Splash stays above the edge gradients; after it leaves, the gradients
    // protect only the app content beneath the native status/navigation icons.
    root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
    setContentView(root);
    ViewCompat.requestApplyInsets(root);
    splashStarted = SystemClock.uptimeMillis();
    handler.postDelayed(dismissSplash, MAX_SPLASH_MS);
    if (state == null) webView.loadUrl(BuildConfig.APP_URL); else webView.restoreState(state);
  }

  private int dp(int value) {
    return Math.round(value * getResources().getDisplayMetrics().density);
  }

  private void updateGradientInsets(int statusBarInsetPx, int navigationBarInsetPx, boolean imeVisible) {
    if (topBarGradient == null || bottomBarGradient == null) return;
    setGradientHeight(topBarGradient, statusBarInsetPx + dp(40));
    setGradientHeight(bottomBarGradient, navigationBarInsetPx + dp(72));
    // Never put a dark fade over the keyboard or the focused composer/input.
    bottomBarGradient.setVisibility(imeVisible ? View.GONE : View.VISIBLE);
  }

  private static void setGradientHeight(View view, int height) {
    FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) view.getLayoutParams();
    if (params != null && params.height != height) {
      params.height = height;
      view.setLayoutParams(params);
    }
  }

  private void applySafeAreaToWebView() {
    if (webView == null) return;
    if (injectedSafeTopCssPx == safeTopCssPx && injectedSafeBottomCssPx == safeBottomCssPx
        && injectedSafeLeftCssPx == safeLeftCssPx && injectedSafeRightCssPx == safeRightCssPx) return;
    injectedSafeTopCssPx = safeTopCssPx;
    injectedSafeBottomCssPx = safeBottomCssPx;
    injectedSafeLeftCssPx = safeLeftCssPx;
    injectedSafeRightCssPx = safeRightCssPx;
    String js = "(function(){var root=document.documentElement;var s=root.style;"
        + "root.classList.add('native-system-bar-gradients');"
        + "s.setProperty('--native-safe-top','" + safeTopCssPx + "px');"
        + "s.setProperty('--native-safe-bottom','" + safeBottomCssPx + "px');"
        + "s.setProperty('--native-safe-left','" + safeLeftCssPx + "px');"
        + "s.setProperty('--native-safe-right','" + safeRightCssPx + "px');"
        + "})();";
    webView.evaluateJavascript(js, null);
  }

  private void installPlayerBridge() {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      PlayerDiagnostics.mark(this, "BRIDGE_UNSUPPORTED"); return;
    }
    PlayerDiagnostics.mark(this, "BRIDGE_INSTALLED");
    Uri base = Uri.parse(BuildConfig.APP_URL);
    String origin = base.getScheme() + "://" + base.getHost() + (base.getPort() < 0 ? "" : ":" + base.getPort());
    WebViewCompat.addWebMessageListener(webView, "VizostenNative", Collections.singleton(origin),
        (view, message, sourceOrigin, isMainFrame, reply) -> {
          PlayerDiagnostics.mark(MainActivity.this, "BRIDGE_MESSAGE");
          String raw = message.getData();
          if (!isMainFrame || sourceOrigin == null || !origin.equalsIgnoreCase(sourceOrigin.toString())
              || raw == null || raw.length() > 262144) { reply.postMessage("invalid-request"); return; }
          try {
            JSONObject data = new JSONObject(raw);
            String action = data.optString("action");
            if ("appInfo".equals(action)) {
              // Lets the web layer decide whether an update is relevant for this
              // build, without the page guessing the installed version.
              JSONObject info = new JSONObject();
              info.put("action", "appInfo");
              info.put("platform", "android");
              info.put("versionCode", BuildConfig.VERSION_CODE);
              info.put("versionName", BuildConfig.VERSION_NAME);
              info.put("abi", AppUpdater.currentAbi());
              info.put("canInstall", updater.canInstall());
              reply.postMessage(info.toString());
              return;
            }
            if ("diagnostics".equals(action)) {
              // No debug chip floats over the artwork any more; the brand in the
              // header reports a long-press instead, like a Telegram easter egg.
              handler.post(() -> { if (!isFinishing()) PlayerDiagnostics.show(MainActivity.this, false); });
              reply.postMessage("ok");
              return;
            }
            if ("installUpdate".equals(action)) {
              String url = data.optString("url", "");
              String sha256 = data.optString("sha256", "");
              Uri target = NativePlayerActivity.safeHttps(url);
              if (target == null || sha256.length() > 64) { reply.postMessage("invalid-url"); return; }
              updater.install(target, sha256.isEmpty() ? null : sha256, new AppUpdater.Listener() {
                @Override public void onProgress(String message, int percent) {
                  JSONObject progress = new JSONObject();
                  try {
                    progress.put("action", "updateProgress");
                    progress.put("message", message);
                    progress.put("percent", percent);
                  } catch (Exception ignored) { return; }
                  webView.post(() -> webView.evaluateJavascript(
                      "window.dispatchEvent(new CustomEvent('vizosten:update',{detail:" + progress + "}))", null));
                }
                @Override public void onFinished(boolean installed) {
                  webView.post(() -> webView.evaluateJavascript(
                      "window.dispatchEvent(new CustomEvent('vizosten:update',{detail:{action:'updateFinished',installed:" + installed + "}}))", null));
                }
              });
              reply.postMessage("update-started");
              return;
            }
            if (playerOpen) { reply.postMessage("already-open"); return; }
            if (!"openPlayer".equals(action)) { reply.postMessage("invalid-request"); return; }
            String contentId = data.optString("contentId", "");
            if (!contentId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
              reply.postMessage("invalid-content"); return;
            }
            Uri stream = NativePlayerActivity.safeHttps(data.optString("streamUrl"));
            if (stream == null) { reply.postMessage("invalid-url"); return; }
            String token = data.optString("sessionToken", "");
            if (token.length() > 4096 || token.contains("\n") || token.contains("\r")) { reply.postMessage("invalid-session"); return; }
            String title = data.optString("title", "ویزوستن");
            if (title.length() > 200) title = title.substring(0, 200);
            long resume = Math.max(0, Math.min(10000000000L, data.optLong("resumeMillis", 0)));
            Intent intent = new Intent(MainActivity.this, NativePlayerActivity.class);
            intent.setData(stream);
            intent.putExtra("contentId", contentId);
            intent.putExtra("title", title);
            intent.putExtra("sessionToken", token);
            intent.putExtra("resumeMillis", resume);
            intent.putStringArrayListExtra("subtitleUrls", safeTrackUrls(data.optJSONArray("subtitleUrls")));
            intent.putStringArrayListExtra("audioUrls", safeTrackUrls(data.optJSONArray("audioUrls")));
            JSONArray variants = safeVersions(data.optJSONArray("versions"));
            if (variants != null && variants.length() > 0) {
              int selected = data.optInt("selectedVersion", 0);
              if (selected < 0 || selected >= variants.length()
                  || !stream.toString().equals(variants.getJSONObject(selected).optString("streamUrl"))) {
                reply.postMessage("invalid-request"); return;
              }
              intent.putExtra("versions", variants.toString());
              intent.putExtra("selectedVersion", selected);
            }
            playerOpen = true;
            PlayerDiagnostics.mark(MainActivity.this, "PLAYER_LAUNCH_REQUESTED");
            try { startActivity(intent); } catch (Exception error) { playerOpen = false; throw error; }
            reply.postMessage("ok");
          } catch (Exception ignored) { reply.postMessage("invalid-request"); }
        });
  }

  private JSONArray safeVersions(JSONArray input) throws org.json.JSONException {
    if (input == null) return null; // Backward-compatible single-source bridge.
    if (input.length() > 1000) throw new org.json.JSONException("too many versions");
    JSONArray result = new JSONArray();
    for (int i = 0; i < input.length(); i++) {
      JSONObject item = input.getJSONObject(i);
      Uri uri = NativePlayerActivity.safeHttps(item.optString("streamUrl"));
      if (uri == null) throw new org.json.JSONException("invalid stream");
      String label = item.optString("label", "نسخه پخش").replaceAll("(?i)https?://\\S+", "").trim();
      if (label.length() > 160) label = label.substring(0, 160);
      if (label.isEmpty()) label = "نسخه پخش";
      JSONObject clean = new JSONObject();
      clean.put("label", label); clean.put("streamUrl", uri.toString());
      clean.put("season", Math.max(0, Math.min(10000, item.optInt("season", 0))));
      clean.put("episode", Math.max(0, Math.min(10000, item.optInt("episode", 0))));
      clean.put("subtitleUrls", new JSONArray(safeTrackUrls(item.optJSONArray("subtitleUrls"))));
      clean.put("audioUrls", new JSONArray(safeTrackUrls(item.optJSONArray("audioUrls"))));
      result.put(clean);
    }
    return result;
  }

  private ArrayList<String> safeTrackUrls(JSONArray array) {
    ArrayList<String> urls = new ArrayList<>();
    if (array == null) return urls;
    for (int i = 0; i < array.length() && urls.size() < 30; i++) {
      Uri uri = NativePlayerActivity.safeHttps(array.optString(i, ""));
      if (uri != null && !urls.contains(uri.toString())) urls.add(uri.toString());
    }
    return urls;
  }

  /**
   * Transparent, edge-to-edge system bars with light native icons. The two
   * protection gradients are separate root-level Views so they fade over the
   * WebView content without changing system-bar hit testing.
   */
  private void applyGlassBars(Window window) {
    if (Build.VERSION.SDK_INT >= 30) {
      window.setStatusBarColor(Color.TRANSPARENT);
      window.setNavigationBarColor(Color.TRANSPARENT);
    }
    View decor = window.getDecorView();
    int flags = decor.getSystemUiVisibility();
    // Keep the layout full-screen behind the bars and use light (white) icons.
    if (Build.VERSION.SDK_INT >= 23) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
    if (Build.VERSION.SDK_INT >= 26) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
    flags |= View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
    decor.setSystemUiVisibility(flags);
  }

  /**
   * Native splash that mirrors the web one: the master logo in a glowing ring,
   * the Persian name, the Latin name under it, and a five-bar film reel instead
   * of a generic spinner.
   */
  private View createSplash() {
    FrameLayout stage = new FrameLayout(this);
    GradientDrawable background = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
        new int[]{Color.rgb(22, 13, 6), Color.rgb(0, 0, 0), Color.rgb(13, 4, 24)});
    stage.setBackground(background);

    LinearLayout column = new LinearLayout(this);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setGravity(Gravity.CENTER_HORIZONTAL);
    float density = getResources().getDisplayMetrics().density;

    FrameLayout badge = new FrameLayout(this);
    GradientDrawable ring = new GradientDrawable();
    ring.setShape(GradientDrawable.OVAL);
    ring.setColor(Color.rgb(10, 10, 13));
    ring.setStroke((int) (2 * density), Color.rgb(247, 181, 44));
    badge.setBackground(ring);
    ImageView logo = new ImageView(this);
    // The cut-out wordmark from the master image, centred in the ring.
    logo.setImageResource(R.drawable.splash_mark);
    logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
    int logoPad = (int) (10 * density);
    logo.setPadding(logoPad, logoPad, logoPad, logoPad);
    logo.setClipToOutline(true);
    badge.setClipToOutline(true);
    badge.addView(logo, new FrameLayout.LayoutParams(-1, -1));
    int badgeSize = (int) (128 * density);
    LinearLayout.LayoutParams badgeParams = new LinearLayout.LayoutParams(badgeSize, badgeSize);
    badgeParams.gravity = Gravity.CENTER_HORIZONTAL;
    column.addView(badge, badgeParams);

    TextView persian = new TextView(this);
    persian.setText("ویزوستن");
    persian.setTextColor(Color.WHITE);
    persian.setTextSize(30);
    persian.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
    persian.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams persianParams = new LinearLayout.LayoutParams(-2, -2);
    persianParams.topMargin = (int) (20 * density);
    column.addView(persian, persianParams);

    TextView latin = new TextView(this);
    latin.setText("V I Z O S T E N");
    latin.setTextColor(Color.rgb(240, 176, 74));
    latin.setTextSize(11);
    latin.setLetterSpacing(0.32f);
    latin.setGravity(Gravity.CENTER);
    column.addView(latin, new LinearLayout.LayoutParams(-2, -2));

    ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleSmall);
    progress.setIndeterminateTintList(ColorStateList.valueOf(Color.rgb(247, 181, 44)));
    LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(-2, -2);
    progressParams.topMargin = (int) (26 * density);
    progressParams.gravity = Gravity.CENTER_HORIZONTAL;
    column.addView(progress, progressParams);

    stage.addView(column, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
    return stage;
  }

  /**
   * Lightweight, touch-transparent edge protection. The shader is rebuilt only
   * when the view size changes (rotation/inset changes), never while scrolling.
   */
  private static final class SystemBarGradientView extends View {
    private static final int EDGE = Color.rgb(8, 17, 28);
    private static final float[] STOPS = {0f, .40f, .72f, 1f};
    private final boolean top;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

    SystemBarGradientView(Activity activity, boolean top) {
      super(activity);
      this.top = top;
      setBackgroundColor(Color.TRANSPARENT);
      setClickable(false);
      setFocusable(false);
      setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
      super.onSizeChanged(width, height, oldWidth, oldHeight);
      if (width <= 0 || height <= 0) { paint.setShader(null); return; }
      int[] colors = top
          ? new int[]{Color.argb(164, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE)),
              Color.argb(112, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE)),
              Color.argb(42, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE)), Color.TRANSPARENT}
          : new int[]{Color.TRANSPARENT,
              Color.argb(30, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE)),
              Color.argb(92, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE)),
              Color.argb(164, Color.red(EDGE), Color.green(EDGE), Color.blue(EDGE))};
      paint.setShader(new LinearGradient(0, 0, 0, height, colors, STOPS, Shader.TileMode.CLAMP));
    }

    @Override protected void onDraw(android.graphics.Canvas canvas) {
      if (paint.getShader() != null) canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
    }
  }

  @Override protected void onResume() {
    super.onResume(); playerOpen = false;
    if (!crashReportShown && PlayerDiagnostics.hasPendingCrash(this)) {
      crashReportShown = true;
      handler.post(() -> { if (!isFinishing()) PlayerDiagnostics.show(this, true); });
    }
  }
  @Override protected void onDestroy() { handler.removeCallbacksAndMessages(null); super.onDestroy(); }
  @Override protected void onSaveInstanceState(Bundle out) { webView.saveState(out); super.onSaveInstanceState(out); }
  @Override public void onBackPressed() { if (webView != null && webView.canGoBack()) webView.goBack(); else super.onBackPressed(); }
}
