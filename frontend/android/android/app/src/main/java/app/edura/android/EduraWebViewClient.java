package app.edura.android;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Capacitor's client loads the offline page for ANY main-frame HTTP error, which would hide Edura's
 * own 404/403/401/429 pages. Here only "server off or unreachable" answers get the offline page.
 * Network failures (no internet, DNS) still go through Capacitor's onReceivedError, unchanged.
 */
final class EduraWebViewClient extends BridgeWebViewClient {
    private final Bridge bridge;

    EduraWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (!request.isForMainFrame() || !WebRules.serverDown(response.getStatusCode())) return;
        String offline = bridge.getErrorUrl();
        if (offline != null) view.loadUrl(offline);
    }
}
