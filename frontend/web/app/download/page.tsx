import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'Get the Android app',
  description:
    'Edura as an app on your Android phone: the same Edura as the website, and it keeps itself up to date.',
};

/** Public on purpose: the release signing certificate (plan Task 0 step 3), so anyone can check a
 * downloaded file. Empty until the release key exists; the check block stays hidden until then. */
const CERT_SHA256 = '';

type Latest = { versionName: string; url: string; sha256: string; size: number };

async function latest(): Promise<Latest | null> {
  const site = process.env.SITE_URL; // set in production (layout.tsx)
  if (!site) return null;
  const base = `https://get.${new URL(site).host}/android/`;
  try {
    const r = await fetch(`${base}latest.json`, { next: { revalidate: 300 } });
    if (!r.ok) return null;
    const j = (await r.json()) as Latest;
    return typeof j.url === 'string' && j.url.startsWith(base) ? j : null; // never link anywhere else
  } catch {
    return null;
  }
}

export default async function Download() {
  const l = await latest();
  return (
    <SiteShell>
      <section className="container section">
        <div className="section-head center">
          <h1>Edura for Android</h1>
          <p>
            The same Edura as the website, with the same sign-in, as an app on your phone. It keeps
            itself up to date.
          </p>
        </div>
        {l ? (
          <div className="card">
            <p className="center">
              <a className="btn" href={l.url}>
                Download for Android
              </a>
            </p>
            <p className="muted center">
              Version {l.versionName} · {(l.size / 1_000_000).toFixed(1)} MB
            </p>
            <h2>Install it</h2>
            <ol>
              <li>When the download finishes, open the file.</li>
              <li>
                If your phone asks, choose <b>Settings</b>, turn on <b>Allow from this source</b>
                and go back.
              </li>
              <li>
                Press <b>Install</b>.
              </li>
              <li>Open Edura from your home screen and sign in as usual.</li>
            </ol>
            <h2>Check the file</h2>
            <p className="muted">
              Only download Edura from this page. The file's SHA-256 is <code>{l.sha256}</code>.
              {CERT_SHA256 && (
                <>
                  {' '}
                  It is signed by the certificate <code>{CERT_SHA256}</code>.
                </>
              )}
            </p>
          </div>
        ) : (
          <p className="empty-state card">The Android app is coming soon.</p>
        )}
        <p className="muted center">
          Needs Android 8 or newer. iPhone: use this website in Safari.
        </p>
      </section>
    </SiteShell>
  );
}
