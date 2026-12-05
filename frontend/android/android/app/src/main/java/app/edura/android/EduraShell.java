package app.edura.android;

import android.os.Build;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Prepares the WebView. A local Capacitor plugin because load() runs while the bridge starts, before
 * the first page loads. It has no @PluginMethod, so pages cannot call it.
 */
@CapacitorPlugin(name = "EduraShell")
public class EduraShell extends Plugin {
    private AppUpdater updater;
    private AppLock lock;

    @Override
    public void load() {
        AppCompatActivity activity = getActivity();
        WebView web = getBridge().getWebView();
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false); // Capacitor serves its own files from https://localhost, not file://
        // Only governs content:// page loads, not the file chooser. Device check: if attaching a photo
        // fails, set this to true and say so here (plan Task 2 step 11).
        s.setAllowContentAccess(false);
        // Geolocation stays on (Capacitor's default): staff check-in and the students' presence ping use it.
        // The site's Permissions-Policy keeps it to Edura's own pages; Android asks the user at first use.
        getBridge().setWebViewClient(new EduraWebViewClient(getBridge()));
        // Capacitor opens its own plugin channel and two JavaScript interfaces to the live site (CapacitorHttp
        // would give a page script native HTTP to any host, past the site's CSP). Edura's pages use none of
        // them, so close all three: EduraNative stays the only way in (plan A5). The core plugins have
        // already loaded by now (Bridge.registerAllPlugins runs them before ours).
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            WebViewCompat.removeWebMessageListener(web, "androidBridge");
        web.removeJavascriptInterface("androidBridge");
        web.removeJavascriptInterface("CapacitorHttpAndroidInterface");
        web.removeJavascriptInterface("CapacitorCookiesAndroidInterface");
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(false); // no student data in the app switcher
        lock = new AppLock(activity);
        updater = new AppUpdater(activity);
        new NativeBridge(activity, web, lock, updater);
        activity.getOnBackPressedDispatcher().addCallback(activity, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else activity.moveTaskToBack(true); // keep the app (and the sign-in) alive, like Home
            }
        });
    }

    @Override
    protected void handleOnResume() {
        lock.onForeground();
        updater.onForeground();
    }

    @Override
    protected void handleOnStop() {
        lock.onBackground();
        updater.onBackground();
    }
}
