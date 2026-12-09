package app.edura.android;

import static org.junit.Assert.*;

import org.junit.Test;

public class WebRulesTest {
    private static final String O = "https://example.com";

    @Test
    public void serverDownOnlyForGatewayErrors() {
        for (int s : new int[] {502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530})
            assertTrue("" + s, WebRules.serverDown(s));
        for (int s : new int[] {200, 301, 400, 401, 403, 404, 429, 500})
            assertFalse("" + s, WebRules.serverDown(s)); // Edura's own pages must show
    }

    @Test
    public void sameOriginIsExact() {
        assertTrue(WebRules.sameOrigin("https://example.com/api/files/1", O));
        assertTrue(WebRules.sameOrigin("https://EXAMPLE.com/x", O));
        assertFalse(WebRules.sameOrigin("http://example.com/x", O));
        assertFalse(WebRules.sameOrigin("https://example.com.evil.net/x", O));
        assertFalse(WebRules.sameOrigin("https://user@example.com/x", O));
        assertFalse(WebRules.sameOrigin("https://example.com:8443/x", O));
        assertFalse(WebRules.sameOrigin("blob:https://example.com/0b1c", O));
        assertFalse(WebRules.sameOrigin("not a url", O));
        assertTrue(WebRules.sameOrigin("http://localhost:3000/x", "http://localhost:3000"));
    }

    @Test
    public void safeFileNames() {
        String n = WebRules.safeFileName("../../etc/passwd");
        assertFalse(n.contains("/"));
        assertFalse(n.startsWith("."));
        assertEquals("download", WebRules.safeFileName(""));
        assertEquals("download", WebRules.safeFileName(null));
        assertEquals("report card.pdf", WebRules.safeFileName("report card.pdf"));
        assertEquals(120, WebRules.safeFileName("a".repeat(300)).length());
    }
}
