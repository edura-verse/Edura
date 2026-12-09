package app.edura.android;

import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG;
import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK;
import static androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

/**
 * Optional app lock (plan Task 14): after 2 minutes away, the page is covered until the phone's
 * fingerprint, face or screen lock is given; cancelling sends the app to the background. It guards a
 * shared phone, not the server: the Security page switches it through NativeBridge.
 */
final class AppLock {
    static final long AFTER_MS = 120_000;

    private final AppCompatActivity activity;
    private final SharedPreferences prefs;
    private View cover;
    private boolean prompting;

    AppLock(AppCompatActivity activity) {
        this.activity = activity;
        prefs = activity.getSharedPreferences("lock", Context.MODE_PRIVATE);
    }

    /** Pure: lock when it is on and the app has been away for at least 2 minutes. */
    static boolean due(long backgroundedAtMs, long nowMs, boolean enabled) {
        return enabled && backgroundedAtMs > 0 && nowMs - backgroundedAtMs >= AFTER_MS;
    }

    /** Only the user's own cancel sends the app away; any other error leaves the cover with a tap to retry,
     * so a system cancel or a removed screen lock can never close the app on every open. */
    static boolean leaveOnError(int code) {
        return code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON;
    }

    /** The reply to {t:'lockState'} and {t:'lock'}: what the Security page shows. */
    String state() {
        return "{\"lock\":" + enabled() + ",\"possible\":" + possible() + "}";
    }

    void setEnabled(boolean on) {
        if (on && !possible()) return; // no screen lock on the phone: nothing could unlock it
        prefs.edit().putBoolean("on", on).putLong("awayAt", 0).apply();
    }

    void onBackground() {
        // Kept on disk, so closing the app does not skip the lock. While locked, the time stays as it was.
        if (cover == null) prefs.edit().putLong("awayAt", System.currentTimeMillis()).apply();
    }

    void onForeground() {
        if (cover != null) {
            prompt(); // came back after cancelling: still locked
            return;
        }
        if (!due(prefs.getLong("awayAt", 0), System.currentTimeMillis(), enabled()) || !possible()) return;
        cover = new FrameLayout(activity);
        cover.setBackgroundColor(0xFFF8FAFC);
        cover.setClickable(true); // the page underneath gets no taps
        cover.setOnClickListener(v -> prompt()); // after a system error: tap to try again
        ((ViewGroup) activity.findViewById(android.R.id.content))
                .addView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        prompt();
    }

    private void unlock() {
        if (cover != null && cover.getParent() != null) ((ViewGroup) cover.getParent()).removeView(cover);
        cover = null;
        prefs.edit().putLong("awayAt", 0).apply();
    }

    private boolean enabled() {
        return prefs.getBoolean("on", false);
    }

    /** Android 11+ allows strong biometrics or the screen lock; 8-10 only weak biometrics with it. */
    private static int authenticators() {
        return Build.VERSION.SDK_INT >= 30 ? BIOMETRIC_STRONG | DEVICE_CREDENTIAL : BIOMETRIC_WEAK | DEVICE_CREDENTIAL;
    }

    private boolean possible() {
        return BiometricManager.from(activity).canAuthenticate(authenticators()) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    private void prompt() {
        if (prompting) return;
        prompting = true;
        BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle("Unlock Edura")
                .setAllowedAuthenticators(authenticators())
                .build();
        new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                prompting = false;
                unlock();
            }

            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                prompting = false;
                if (leaveOnError(code)) activity.moveTaskToBack(true); // cancelled: stay locked, like pressing Home
                else if (!possible()) unlock(); // the phone has no screen lock any more: nothing could unlock it
            }
        }).authenticate(info);
    }
}
