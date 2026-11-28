package com.viceworld.mobile.lite;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Oyunu (assets/index.html) tam ekran bir WebView içinde çalıştırır.
 * Kayıt SharedPreferences'a yazılır. İnternet izni yoktur.
 */
public class MainActivity extends Activity {
    private static final String TAG = "ViceWorld";
    private static final String START_URL = "file:///android_asset/index.html";
    private static final String PREFS = "viceworld";
    private static final String SAVE_KEY = "save.slot1";
    private static final String SETTINGS_KEY = "settings";
    private static final int MAX_SAVE_CHARS = 64 * 1024;

    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = createWebView();
        setContentView(web);
        web.loadUrl(START_URL);
        Log.i(TAG, "[ViceTest] ActivityCreated sdk=" + Build.VERSION.SDK_INT);
    }

    private WebView createWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(Color.rgb(11, 6, 22));

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        // Yalnızca paket içindeki dosyalar (android_asset) okunur.
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        // Oyun müziği ve sesleri kodla üretilir; menüde dokunuş beklemeden başlayabilir.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setTextZoom(100);

        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        view.setHapticFeedbackEnabled(false);
        view.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View target) {
                return true;
            }
        });
        view.addJavascriptInterface(new Bridge(), "ViceAndroid");

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView target, WebResourceRequest request) {
                return true; // Oyun sayfasından başka bir yere gidilmez.
            }

            @Override
            public boolean onRenderProcessGone(WebView target, RenderProcessGoneDetail detail) {
                Log.e(TAG, "[ViceTest] RenderProcessGone");
                if (target == web) {
                    web = null;
                    remove(target);
                    recreate();
                }
                return true;
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.e(TAG, message.message() + " @" + message.sourceId() + ":" + message.lineNumber());
                } else {
                    Log.i(TAG, message.message());
                }
                return true;
            }
        });

        // Otomatik sınama dokunma konumlarını hesaplayabilsin diye görünümün ekrandaki yeri yazılır.
        view.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(final View target, int left, int top, int right, int bottom,
                    int oldLeft, int oldTop, int oldRight, int oldBottom) {
                target.post(new Runnable() {
                    @Override
                    public void run() {
                        int[] at = new int[2];
                        target.getLocationOnScreen(at);
                        Log.i(TAG, "[ViceTest] WebViewBounds x=" + at[0] + " y=" + at[1]
                                + " w=" + target.getWidth() + " h=" + target.getHeight());
                    }
                });
            }
        });
        return view;
    }

    private static void remove(WebView view) {
        ViewParent parent = view.getParent();
        if (parent instanceof ViewGroup) {
            ((ViewGroup) parent).removeView(view);
        }
        view.destroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    /** Geri tuşu: oyunda duraklatır / devam eder, ana menüde uygulamayı kapatır. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("!!(window.ViceGame && window.ViceGame.onBack())", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) {
                    finish();
                }
            }
        });
    }

    @Override
    protected void onPause() {
        if (web != null) {
            // Oyun duraklatılıp kaydedilir.
            web.evaluateJavascript("window.ViceGame && window.ViceGame.onHostPause()", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.ViceGame && window.ViceGame.onHostResume()", null);
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            WebView old = web;
            web = null;
            remove(old);
        }
        super.onDestroy();
    }

    /** Oyun kodunun (window.ViceAndroid) kullanabildiği tek yerel arayüz. */
    private final class Bridge {
        private SharedPreferences preferences() {
            return getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        }

        @JavascriptInterface
        public String load() {
            return preferences().getString(SAVE_KEY, "");
        }

        @JavascriptInterface
        public boolean save(String text) {
            if (text == null || text.length() > MAX_SAVE_CHARS) {
                return false;
            }
            return preferences().edit().putString(SAVE_KEY, text).commit();
        }

        @JavascriptInterface
        public String loadSettings() {
            return preferences().getString(SETTINGS_KEY, "");
        }

        @JavascriptInterface
        public boolean saveSettings(String text) {
            if (text == null || text.length() > 1024) {
                return false;
            }
            return preferences().edit().putString(SETTINGS_KEY, text).commit();
        }

        @JavascriptInterface
        public void quit() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    finish();
                }
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (PackageManager.NameNotFoundException e) {
                return "?";
            }
        }
    }
}
