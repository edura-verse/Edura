package app.edura.android;

import static org.junit.Assert.*;

import java.util.Collections;
import java.util.Set;
import org.junit.Test;

public class UpdatePolicyTest {
    private static final String BASE = "https://get.example.com/android/";
    private static final String SHA = "ab".repeat(32);
    private static final String OK_URL = BASE + "edura-1.0.1.apk";
    private static final Set<String> KEY = Collections.singleton("key-a");

    private static String json(long code, long min, String url, String sha, long size) {
        return "{\"versionCode\":" + code + ",\"minVersionCode\":" + min + ",\"url\":\"" + url
                + "\",\"sha256\":\"" + sha + "\",\"size\":" + size + ",\"notes\":\"x\"}";
    }

    private static UpdatePolicy.Manifest m(long code, long min) {
        return UpdatePolicy.parse(json(code, min, OK_URL, SHA, 5_000_000), BASE);
    }

    @Test
    public void parsesAGoodManifest() {
        UpdatePolicy.Manifest m = m(1000001, 1000000);
        assertEquals(1000001, m.versionCode);
        assertEquals(1000000, m.minVersionCode);
        assertEquals(OK_URL, m.url);
        assertEquals(SHA, m.sha256);
        assertEquals(5_000_000, m.size);
    }

    private static void rejects(String json) {
        try {
            UpdatePolicy.parse(json, BASE);
            fail("accepted: " + json);
        } catch (IllegalArgumentException expected) {
            // ok
        }
    }

    @Test
    public void rejectsAnythingOdd() {
        rejects(json(2, 0, "https://evil.example/android/edura-1.0.1.apk", SHA, 10)); // another host
        rejects(json(2, 0, "http://get.example.com/android/edura-1.0.1.apk", SHA, 10)); // not https
        rejects(json(2, 0, BASE + "../edura-1.0.1.apk", SHA, 10)); // path tricks
        rejects(json(2, 0, BASE + "x/edura-1.0.1.apk", SHA, 10)); // sub-folder
        rejects(json(2, 0, BASE + "edura-1.0.1.apk?x=1", SHA, 10)); // query
        rejects(json(2, 0, OK_URL, "ABC", 10)); // bad hash
        rejects(json(2, 0, OK_URL, SHA.toUpperCase(), 10)); // CI writes lowercase only
        rejects(json(2, 3, OK_URL, SHA, 10)); // required version above the release
        rejects(json(0, 0, OK_URL, SHA, 10)); // no version
        rejects(json(2, 0, OK_URL, SHA, 0)); // empty file
        rejects(json(2, 0, OK_URL, SHA, 500L * 1024 * 1024)); // absurd size
        rejects("not json");
        rejects("{}");
    }

    @Test
    public void decides() {
        assertEquals(UpdatePolicy.Action.NONE, UpdatePolicy.decide(1000001, m(1000001, 0))); // same
        assertEquals(UpdatePolicy.Action.NONE, UpdatePolicy.decide(1000002, m(1000001, 0))); // older
        assertEquals(UpdatePolicy.Action.OPTIONAL, UpdatePolicy.decide(1000000, m(1000001, 1000000)));
        assertEquals(UpdatePolicy.Action.MANDATORY, UpdatePolicy.decide(1000000, m(1000002, 1000001)));
    }

    @Test
    public void optionalUpdatesWaitForWifi() {
        assertFalse(UpdatePolicy.mayDownload(UpdatePolicy.Action.OPTIONAL, true));
        assertTrue(UpdatePolicy.mayDownload(UpdatePolicy.Action.OPTIONAL, false));
        assertTrue(UpdatePolicy.mayDownload(UpdatePolicy.Action.MANDATORY, true));
        assertFalse(UpdatePolicy.mayDownload(UpdatePolicy.Action.NONE, false));
    }

    @Test
    public void acceptsOnlyTheApkThatWasPromised() {
        UpdatePolicy.Manifest m = m(1000001, 0);
        assertTrue(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, KEY, KEY));
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, Collections.singleton("key-b"), KEY)); // other signer
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, "cd".repeat(32), KEY, KEY)); // other bytes
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000002, SHA, KEY, KEY)); // not the promised version
        assertFalse(UpdatePolicy.acceptApk(m, 1000001, 1000001, SHA, KEY, KEY)); // not newer
        assertFalse(UpdatePolicy.acceptApk(m, 1000000, 1000001, SHA, Collections.emptySet(), KEY)); // unsigned
    }

    @Test
    public void checksEverySixHoursAndBacksOffAnHourAfterAFailure() {
        long h = 60L * 60 * 1000, now = 100 * h;
        assertTrue(UpdatePolicy.checkDue(now, 0, 0)); // never checked
        assertFalse(UpdatePolicy.checkDue(now, now - 5 * h, 0)); // up to date 5 h ago
        assertTrue(UpdatePolicy.checkDue(now, now - 6 * h, 0));
        assertFalse(UpdatePolicy.checkDue(now, 0, now - 30 * 60 * 1000)); // failed 30 min ago: no re-download yet
        assertTrue(UpdatePolicy.checkDue(now, 0, now - h));
        assertTrue(UpdatePolicy.checkDue(now, now + h, now + h)); // clock set back: check rather than never
    }

    @Test
    public void aRefusedReleaseIsSkippedUntilTheManifestChanges() {
        UpdatePolicy.Manifest a = m(1000001, 0);
        String refused = UpdatePolicy.refusalKey(a);
        assertEquals(refused, UpdatePolicy.refusalKey(m(1000001, 0)));
        assertNotEquals(refused, UpdatePolicy.refusalKey(m(1000002, 0)));
        assertNotEquals(refused, UpdatePolicy.refusalKey(
                UpdatePolicy.parse(json(1000001, 0, OK_URL, "cd".repeat(32), 5_000_000), BASE)));
    }

    @Test
    public void silentInstallWaitsTenMinutesAwayAndNeverDuringOurOwnPickers() {
        assertFalse(UpdatePolicy.silentInstallOk(9 * 60 * 1000, false)); // a quick trip to another app
        assertTrue(UpdatePolicy.silentInstallOk(10 * 60 * 1000, false));
        assertFalse(UpdatePolicy.silentInstallOk(60 * 60 * 1000, true)); // "Save to" or print screen still open
    }
}
