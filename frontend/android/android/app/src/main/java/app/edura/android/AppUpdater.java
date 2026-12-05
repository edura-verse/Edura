package app.edura.android;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.app.PendingIntent;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps the app itself up to date (plan A2). Checks latest.json when the app opens (at most every
 * 6 h once up to date, an hour after a failure), downloads optional updates on Wi-Fi only, verifies
 * the APK before anything is shown and never downloads a refused release twice, then installs it:
 * on Android 12+ silently after 10 minutes in the background, otherwise after one tap.
 */
final class AppUpdater {
    private static final String TAG = "EduraUpdate";

    private final AppCompatActivity activity;
    private final SharedPreferences prefs;
    private final File dir;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private volatile File ready; // verified APK waiting to be installed
    private volatile UpdatePolicy.Action readyAction = UpdatePolicy.Action.NONE;
    private volatile long readyCode;
    private volatile boolean checking;
    private boolean dialogOpen;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long awayAt;
    private boolean ownScreenOpen; // our "Save to" or print screen sent the app to the background
    private final Runnable silentInstall = () -> {
        if (ready != null && readyAction == UpdatePolicy.Action.OPTIONAL && silentPossible() && !inCall()
                && UpdatePolicy.silentInstallOk(System.currentTimeMillis() - awayAt, ownScreenOpen)) install();
    };

    AppUpdater(AppCompatActivity activity) {
        this.activity = activity;
        prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
        dir = new File(activity.getCacheDir(), "updates");
    }

    /** NativeBridge calls this just before it opens the "Save to" or print screen. */
    void holdForOwnScreen() {
        ownScreenOpen = true;
    }

    void onForeground() {
        main.removeCallbacks(silentInstall);
        ownScreenOpen = false;
        if (BuildConfig.UPDATE_BASE.isEmpty()) return; // debug and test builds never update themselves
        if (ready != null) {
            prompt();
            return;
        }
        if (checking || !UpdatePolicy.checkDue(System.currentTimeMillis(), prefs.getLong("lastQuietCheck", 0),
                prefs.getLong("lastFailure", 0))) return;
        checking = true;
        io.execute(() -> {
            try {
                check();
            } finally {
                checking = false;
            }
        });
    }

    void onBackground() {
        // Android 12+: install once the user has been away a while; the next open is the new version.
        // Not at once: a picker, the print screen or a locked phone also stop the app mid-task.
        awayAt = System.currentTimeMillis();
        main.removeCallbacks(silentInstall);
        if (ready != null) main.postDelayed(silentInstall, UpdatePolicy.SILENT_INSTALL_AFTER_MS);
    }

    private void check() {
        try {
            long installed = BuildConfig.VERSION_CODE;
            UpdatePolicy.Manifest m = UpdatePolicy.parse(get(BuildConfig.UPDATE_BASE + "latest.json"), BuildConfig.UPDATE_BASE);
            UpdatePolicy.Action action = UpdatePolicy.decide(installed, m);
            removeDownloadsExcept(m.versionCode);
            if (action == UpdatePolicy.Action.NONE) {
                prefs.edit().putLong("lastQuietCheck", System.currentTimeMillis()).putBoolean("needsTap", false).apply();
                return;
            }
            if (UpdatePolicy.refusalKey(m).equals(prefs.getString("refused", ""))) return; // same bad release: never again
            if (!UpdatePolicy.mayDownload(action, isMetered())) return;
            File apk = new File(dir, "edura-" + m.versionCode + ".apk");
            if (!apk.exists() || !m.sha256.equals(sha256(apk))) download(m.url, apk, m.size);
            PackageManager pm = activity.getPackageManager();
            PackageInfo archive = pm.getPackageArchiveInfo(apk.getPath(), signingFlag());
            if (archive == null
                    || !UpdatePolicy.acceptApk(m, installed, versionCode(archive), sha256(apk), signers(archive),
                            signers(pm.getPackageInfo(activity.getPackageName(), signingFlag())))) {
                Log.w(TAG, "downloaded APK refused");
                apk.delete();
                prefs.edit().putString("refused", UpdatePolicy.refusalKey(m)).putLong("lastFailure", System.currentTimeMillis()).apply();
                return;
            }
            ready = apk;
            readyAction = action;
            readyCode = m.versionCode;
            activity.runOnUiThread(this::prompt);
        } catch (IOException | IllegalArgumentException | PackageManager.NameNotFoundException e) {
            Log.w(TAG, "update check failed; trying again in an hour at the earliest", e);
            prefs.edit().putLong("lastFailure", System.currentTimeMillis()).apply();
        }
    }

    private void prompt() {
        if (dialogOpen || ready == null) return;
        boolean required = readyAction == UpdatePolicy.Action.MANDATORY;
        if (!required && silentPossible()) return; // installs by itself in the background
        if (!required && prefs.getLong("laterFor", 0) == readyCode) return; // "Later" was chosen for this version
        dialogOpen = true;
        AlertDialog.Builder b = new AlertDialog.Builder(activity)
                .setTitle(required ? "Update required" : "Update ready")
                .setMessage(required
                        ? "This version of Edura is too old to keep working. Install the update to continue."
                        : "A new version of Edura is ready. It takes a few seconds to install.")
                .setCancelable(!required)
                .setPositiveButton("Install", (d, w) -> installOrAllow())
                .setOnDismissListener(d -> dialogOpen = false);
        if (!required) b.setNegativeButton("Later", (d, w) -> prefs.edit().putLong("laterFor", readyCode).apply());
        b.show();
    }

    private void installOrAllow() {
        if (canInstall()) {
            install();
            return;
        }
        // Once only: Settings → Install unknown apps → Edura → Allow. The dialog comes back on return.
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + activity.getPackageName())));
    }

    private void install() {
        File apk = ready;
        if (apk == null) return;
        io.execute(() -> {
            try {
                PackageInstaller pi = activity.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(activity.getPackageName());
                p.setSize(apk.length());
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                int id = pi.createSession(p);
                try (PackageInstaller.Session s = pi.openSession(id)) {
                    try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("edura.apk", 0, apk.length())) {
                        Io.copy(in, out, apk.length());
                        s.fsync(out);
                    }
                    Intent done = new Intent(activity, InstallResultReceiver.class);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(activity, id, done, flags).getIntentSender());
                }
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "install failed", e);
            }
        });
    }

    private boolean canInstall() {
        return activity.getPackageManager().canRequestPackageInstalls(); // minSdk 26
    }

    /** Android 12+, allowed once by the user, and Android has not asked for a tap before (needsTap). */
    private boolean silentPossible() {
        return Build.VERSION.SDK_INT >= 31 && canInstall() && !prefs.getBoolean("needsTap", false);
    }

    private boolean inCall() {
        int mode = ((AudioManager) activity.getSystemService(Context.AUDIO_SERVICE)).getMode();
        return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
    }

    private boolean isMetered() {
        ConnectivityManager cm = (ConnectivityManager) activity.getSystemService(Context.CONNECTIVITY_SERVICE);
        return cm == null || cm.isActiveNetworkMetered();
    }

    private static String get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(10_000);
        c.setReadTimeout(10_000);
        try (InputStream in = c.getInputStream()) {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            Io.copy(in, b, 64 * 1024);
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    private void download(String url, File apk, long size) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no cache folder");
        File part = new File(dir, apk.getName() + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15_000);
        c.setReadTimeout(60_000);
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            if (Io.copy(in, out, size) != size) throw new IOException("short download");
        } finally {
            c.disconnect();
        }
        if (!part.renameTo(apk)) throw new IOException("rename failed");
    }

    private void removeDownloadsExcept(long versionCode) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) if (!f.getName().equals("edura-" + versionCode + ".apk")) f.delete();
    }

    private static String sha256(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) != -1; ) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @SuppressWarnings("deprecation")
    private static int signingFlag() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo i) {
        return Build.VERSION.SDK_INT >= 28 ? i.getLongVersionCode() : i.versionCode;
    }

    /** SHA-256 of every certificate the package is signed with (its rotation history included). */
    @SuppressWarnings("deprecation")
    private static Set<String> signers(PackageInfo i) {
        Signature[] sigs;
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo s = i.signingInfo;
            sigs = s == null ? null : s.hasMultipleSigners() ? s.getApkContentsSigners() : s.getSigningCertificateHistory();
        } else {
            sigs = i.signatures;
        }
        Set<String> out = new HashSet<>();
        if (sigs != null) {
            for (Signature sig : sigs) {
                try {
                    out.add(hex(MessageDigest.getInstance("SHA-256").digest(sig.toByteArray())));
                } catch (NoSuchAlgorithmException e) {
                    throw new IllegalStateException(e);
                }
            }
        }
        return out;
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }
}
