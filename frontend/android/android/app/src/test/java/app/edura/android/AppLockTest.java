package app.edura.android;

import static org.junit.Assert.*;

import androidx.biometric.BiometricPrompt;
import org.junit.Test;

public class AppLockTest {
    private static final long T = 1_000_000_000L;

    @Test
    public void locksOnlyAfterTwoMinutesAwayWhenOn() {
        assertFalse(AppLock.due(T, T + 600_000, false)); // switched off
        assertFalse(AppLock.due(T, T + 119_000, true)); // back within 2 minutes
        assertTrue(AppLock.due(T, T + 120_000, true));
        assertFalse(AppLock.due(0, T, true)); // never left the app (first open is handled apart)
    }

    @Test
    public void onlyTheUsersOwnCancelSendsTheAppAway() {
        assertTrue(AppLock.leaveOnError(BiometricPrompt.ERROR_USER_CANCELED));
        assertTrue(AppLock.leaveOnError(BiometricPrompt.ERROR_NEGATIVE_BUTTON));
        assertFalse(AppLock.leaveOnError(BiometricPrompt.ERROR_CANCELED)); // the system's, e.g. a focus change
        assertFalse(AppLock.leaveOnError(BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL)); // screen lock removed
        assertFalse(AppLock.leaveOnError(BiometricPrompt.ERROR_LOCKOUT));
    }
}
