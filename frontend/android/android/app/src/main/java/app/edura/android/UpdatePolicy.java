package app.edura.android;

import java.util.Collections;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads latest.json and decides what to do (plan A2, A3). Pure Java: covered by JVM tests. */
final class UpdatePolicy {
    enum Action { NONE, OPTIONAL, MANDATORY }

    static final long MAX_APK_BYTES = 100L * 1024 * 1024;
    static final long CHECK_EVERY_MS = 6L * 60 * 60 * 1000; // once up to date
    static final long RETRY_AFTER_FAILURE_MS = 60L * 60 * 1000; // a failed or refused download
    static final long SILENT_INSTALL_AFTER_MS = 10L * 60 * 1000; // away this long before a background install

    static final class Manifest {
        final long versionCode;
        final long minVersionCode;
        final String url;
        final String sha256;
        final long size;

        Manifest(long versionCode, long minVersionCode, String url, String sha256, long size) {
            this.versionCode = versionCode;
            this.minVersionCode = minVersionCode;
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
        }
    }

    private UpdatePolicy() {}

    /** updateBase is "https://get.<domain>/android/". Anything missing, malformed or elsewhere is refused. */
    static Manifest parse(String json, String updateBase) {
        try {
            JSONObject o = new JSONObject(json);
            long code = o.getLong("versionCode");
            long min = o.optLong("minVersionCode", 0);
            String url = o.getString("url");
            String sha = o.getString("sha256");
            long size = o.getLong("size");
            if (code <= 0 || min < 0 || min > code) throw new IllegalArgumentException("version codes");
            String file = url.startsWith(updateBase) ? url.substring(updateBase.length()) : "";
            if (!file.matches("edura-[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")) throw new IllegalArgumentException("url");
            if (!sha.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("sha256");
            if (size <= 0 || size > MAX_APK_BYTES) throw new IllegalArgumentException("size");
            return new Manifest(code, min, url, sha, size);
        } catch (JSONException e) {
            throw new IllegalArgumentException("json", e);
        }
    }

    static Action decide(long installed, Manifest m) {
        if (m.versionCode <= installed) return Action.NONE;
        return installed < m.minVersionCode ? Action.MANDATORY : Action.OPTIONAL;
    }

    /** Time since t, counting a clock set back as "long ago" so checks never stop. */
    private static long since(long now, long t) {
        return now < t ? Long.MAX_VALUE : now - t;
    }

    /** At most every 6 h once up to date, and not again within an hour of a failure (data costs money). */
    static boolean checkDue(long now, long lastUpToDate, long lastFailure) {
        return since(now, lastUpToDate) >= CHECK_EVERY_MS && since(now, lastFailure) >= RETRY_AFTER_FAILURE_MS;
    }

    /** Remembered after a refused APK, so the same release is never downloaded again; a new manifest differs. */
    static String refusalKey(Manifest m) {
        return m.versionCode + ":" + m.sha256;
    }

    /** A background install waits until the user has been away 10 minutes and never runs while our own
     * "Save to" or print screen is open (the install would end the app and lose the file or print job). */
    static boolean silentInstallOk(long awayMs, boolean ownScreenOpen) {
        return !ownScreenOpen && awayMs >= SILENT_INSTALL_AFTER_MS;
    }

    /** Optional updates wait for Wi-Fi (mobile data costs money); required ones download anywhere. */
    static boolean mayDownload(Action a, boolean metered) {
        return a == Action.MANDATORY || (a == Action.OPTIONAL && !metered);
    }

    /** Only the exact APK the manifest promised, newer than this app, from our own key, may be offered. */
    static boolean acceptApk(Manifest m, long installed, long apkVersionCode, String apkSha256,
                             Set<String> apkSigners, Set<String> ownSigners) {
        return apkVersionCode == m.versionCode
                && apkVersionCode > installed
                && m.sha256.equals(apkSha256)
                && !apkSigners.isEmpty()
                && !Collections.disjoint(apkSigners, ownSigners);
    }
}
