package app.edura.android;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

final class Io {
    private Io() {}

    /** Copies in to out; fails once more than max bytes arrive. Returns the bytes copied. */
    static long copy(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long total = 0;
        for (int n; (n = in.read(buf)) != -1; ) {
            total += n;
            if (total > max) throw new IOException("more than " + max + " bytes");
            out.write(buf, 0, n);
        }
        return total;
    }
}
