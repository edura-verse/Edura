package app.edura.android;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Printing and file downloads for Edura pages (the WebView does neither). The channel and the
 * start-up script exist only for BuildConfig.SERVER_ORIGIN and only in the main frame (plan A5).
 * The Security page also switches the app lock through it (plan Task 14).
 * Files are saved through Android's "Save to" picker, so the app needs no storage permission.
 */
final class NativeBridge {
    private static final class Pending {
        final String url; // same-origin file to fetch, or null
        final byte[] bytes; // file already in hand, or null
        final String userAgent;

        Pending(String url, byte[] bytes, String userAgent) {
            this.url = url;
            this.bytes = bytes;
            this.userAgent = userAgent;
        }
    }

    private final AppCompatActivity activity;
    private final WebView web;
    private final AppLock lock;
    private final AppUpdater updater;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ActivityResultLauncher<Intent> chooseTarget;
    private Pending pending;

    NativeBridge(AppCompatActivity activity, WebView web, AppLock lock, AppUpdater updater) {
        this.activity = activity;
        this.web = web;
        this.lock = lock;
        this.updater = updater;
        chooseTarget = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            Pending p = pending;
            pending = null;
            Uri target = result.getData() == null ? null : result.getData().getData();
            if (p != null && result.getResultCode() == Activity.RESULT_OK && target != null) io.execute(() -> write(p, target));
        });
        // Both exist from WebView 87; the app requires 111 (capacitor.config.ts).
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        Set<String> edura = Collections.singleton(BuildConfig.SERVER_ORIGIN);
        WebViewCompat.addWebMessageListener(web, "EduraNative", edura, this::onMessage);
        WebViewCompat.addDocumentStartJavaScript(web, raw(R.raw.edura_bridge), edura);
        // Downloads that bypass the script (a server answer with Content-Disposition: attachment).
        web.setDownloadListener((url, ua, disposition, mime, length) -> {
            if (WebRules.sameOrigin(url, BuildConfig.SERVER_ORIGIN))
                save(new Pending(url, null, ua), URLUtil.guessFileName(url, disposition, mime), mime);
            else toast("This file can't be saved in the app.");
        });
    }

    private void onMessage(WebView view, WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        if (!isMainFrame || message.getData() == null) return;
        try {
            JSONObject m = new JSONObject(message.getData());
            String ua = web.getSettings().getUserAgentString();
            switch (m.getString("t")) {
                case "print":
                    print();
                    break;
                case "saveData":
                    save(new Pending(null, Base64.decode(m.getString("data"), Base64.DEFAULT), ua), m.optString("name"), m.optString("mime"));
                    break;
                case "saveUrl":
                    String url = m.getString("url");
                    if (WebRules.sameOrigin(url, BuildConfig.SERVER_ORIGIN)) save(new Pending(url, null, ua), m.optString("name"), "");
                    break;
                case "lockState": // the Security page asks whether to show the App lock switch
                    reply.postMessage(lock.state());
                    break;
                case "lock":
                    lock.setEnabled(m.getBoolean("on"));
                    reply.postMessage(lock.state());
                    break;
                default:
                    break;
            }
        } catch (JSONException | IllegalArgumentException e) {
            // Not a message our script sends: ignore it.
        }
    }

    private void print() {
        updater.holdForOwnScreen(); // no background update install while the print screen is open
        PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        pm.print("Edura", web.createPrintDocumentAdapter("Edura"), new PrintAttributes.Builder().build());
    }

    private void save(Pending p, String name, String mime) {
        pending = p;
        updater.holdForOwnScreen(); // no background update install while "Save to" is open
        chooseTarget.launch(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime)
                .putExtra(Intent.EXTRA_TITLE, WebRules.safeFileName(name)));
    }

    private void write(Pending p, Uri target) {
        try (OutputStream out = activity.getContentResolver().openOutputStream(target)) {
            if (out == null) throw new IOException("no output stream");
            if (p.bytes != null) out.write(p.bytes);
            else fetch(p.url, p.userAgent, out);
            toast("Saved.");
        } catch (IOException e) {
            toast("Couldn't save the file. Please try again.");
        }
    }

    /** Same-origin requests carry the session cookie. One redirect elsewhere (a signed file link) is followed without it. */
    private static void fetch(String url, String ua, OutputStream out) throws IOException {
        HttpURLConnection c = open(url, ua, true);
        int code = c.getResponseCode();
        if (code >= 300 && code < 400) {
            URL next = new URL(new URL(url), c.getHeaderField("Location"));
            c.disconnect();
            if (!"https".equals(next.getProtocol()) && !BuildConfig.DEBUG) throw new IOException("insecure redirect");
            c = open(next.toString(), ua, WebRules.sameOrigin(next.toString(), BuildConfig.SERVER_ORIGIN));
            code = c.getResponseCode();
        }
        try {
            if (code != 200) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                Io.copy(in, out, Long.MAX_VALUE);
            }
        } finally {
            c.disconnect();
        }
    }

    private static HttpURLConnection open(String url, String ua, boolean withCookie) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false); // never carry the cookie to another host by accident
        c.setConnectTimeout(15_000);
        c.setReadTimeout(60_000);
        c.setRequestProperty("User-Agent", ua);
        if (withCookie) {
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
        }
        return c;
    }

    private String raw(int id) {
        try (InputStream in = activity.getResources().openRawResource(id)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            Io.copy(in, b, 1 << 20);
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private void toast(String text) {
        activity.runOnUiThread(() -> Toast.makeText(activity, text, Toast.LENGTH_SHORT).show());
    }
}
