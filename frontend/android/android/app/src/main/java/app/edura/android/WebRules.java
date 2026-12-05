package app.edura.android;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Small pure rules for the WebView. No Android calls, so JVM tests cover them. */
final class WebRules {
    private WebRules() {}

    /** Cloudflare/gateway answers meaning "the server is off or unreachable". Everything else is Edura's own page. */
    static boolean serverDown(int status) {
        return status == 502 || status == 503 || status == 504 || (status >= 520 && status <= 530);
    }

    /** True only when url has exactly this origin (scheme, host, port). origin has no trailing slash. */
    static boolean sameOrigin(String url, String origin) {
        try {
            URI u = new URI(url);
            if (u.getScheme() == null || u.getHost() == null || u.getRawUserInfo() != null) return false;
            String o = u.getScheme().toLowerCase(Locale.ROOT) + "://" + u.getHost().toLowerCase(Locale.ROOT)
                    + (u.getPort() == -1 ? "" : ":" + u.getPort());
            return o.equals(origin);
        } catch (URISyntaxException e) {
            return false;
        }
    }

    /** A name the "Save to" picker can use: no path parts, no control characters, not hidden, at most 120 chars. */
    static String safeFileName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^[.\\s]+", "").trim();
        if (n.length() > 120) n = n.substring(0, 120);
        return n.isEmpty() ? "download" : n;
    }
}
