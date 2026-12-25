'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';

/** Same colours as Figma T33. The picker and the hex box allow any other #rrggbb. */
const SWATCHES = ['#1f4d3d', '#234690', '#b23a27', '#6b2d5c', '#a8741a', '#3b4a5a'];
const HEX = /^#[0-9a-f]{6}$/i;
const LOGO_MAX = 500 * 1024;

const OWN = {
  UNSUPPORTED_MEDIA_TYPE: 'Use a PNG or JPEG image.',
  PAYLOAD_TOO_LARGE: 'The logo must be 500 KB or smaller.',
};

interface Props {
  /** A new owner who must save this before the portal opens. */
  firstRun: boolean;
  manage: boolean;
  /** The organization code (its address is <code>.<domain>). */
  code: string;
  legalName: string;
  savedName: string;
  savedColor: string | null;
  hasLogo: boolean;
  version: number;
  /** https://<code>.<domain>, or null while school addresses are off. */
  address: string | null;
}

/**
 * Figma T33: name, logo and colour on the left, a live preview of the sign-in card and the app bar
 * on the right. Saving sends the logo (if changed), then the name and colour; then the page refreshes
 * itself so the card at the top of the menu and the app bar show the new look. A new owner goes on to the dashboard.
 */
export function BrandingForm(p: Props) {
  const router = useRouter();
  const [name, setName] = useState(p.savedName || p.legalName);
  const [color, setColor] = useState(
    p.savedColor && HEX.test(p.savedColor) ? p.savedColor : SWATCHES[0],
  );
  const [hex, setHex] = useState(color);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  // A data: address, not a blob: one: the page's security policy (next.config.ts) allows images
  // only from the site itself and data:, so a blob: preview would show as a broken picture.
  useEffect(() => {
    if (!file) return setFileUrl(null);
    let stale = false;
    const reader = new FileReader();
    reader.onload = () => {
      if (!stale && typeof reader.result === 'string') setFileUrl(reader.result);
    };
    reader.readAsDataURL(file);
    return () => {
      stale = true;
      reader.abort();
    };
  }, [file]);

  const shown = name.trim() || p.legalName;
  const logoSrc =
    fileUrl ??
    (p.hasLogo && !removeLogo && !logoBroken
      ? `/api/branding/${p.code}/logo?v=${p.version}`
      : null);

  function pickFile(f: File | undefined) {
    if (!f) return;
    if (f.type !== 'image/png' && f.type !== 'image/jpeg')
      return setError(OWN.UNSUPPORTED_MEDIA_TYPE);
    if (f.size > LOGO_MAX) return setError(OWN.PAYLOAD_TOO_LARGE);
    setError(null);
    setFile(f);
    setRemoveLogo(false);
  }

  function chooseColor(c: string) {
    setColor(c);
    setHex(c);
  }

  function typeHex(v: string) {
    const t = v.startsWith('#') ? v : `#${v}`;
    setHex(t);
    if (HEX.test(t)) setColor(t.toLowerCase());
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      // 1. The logo, when it changed. A failed logo stops here, before the name and colour are saved.
      if (file) {
        const res = await fetch('/api/settings/logo', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { code?: string };
          setError(messageFor(data, OWN));
          return setBusy(false);
        }
      } else if (removeLogo && p.hasLogo) {
        const r = await send('DELETE', '/settings/logo');
        if (!r.ok) {
          setError(messageFor(r.data.code));
          return setBusy(false);
        }
      }
      // 2. The name and colour, which also marks the branding as chosen.
      const r = await send('PUT', '/settings/branding', {
        displayName: name.trim(),
        brandColor: color,
      });
      if (!r.ok) {
        setError(
          fieldProblems(r.data, { displayName: 'Name', brandColor: 'Colour' }) ??
            messageFor(r.data),
        );
        return setBusy(false);
      }
    } catch {
      setError(messageFor('NETWORK'));
      return setBusy(false);
    }
    setSaved(true);
    setFile(null);
    setRemoveLogo(false);
    setBusy(false);
    // Show the new look at once: the menu card and app bar are drawn by the layout, which a
    // refresh draws again. A new owner then goes on to the dashboard.
    router.refresh();
    // A full page load from here lets the server take them to the organization's own address.
    const away = p.address && new URL(p.address).host !== window.location.host;
    if (p.firstRun || away) {
      const to = p.firstRun ? '/dashboard' : '/admin/settings/branding';
      window.setTimeout(() => window.location.assign(to), 900);
    }
  }

  async function copy() {
    if (!p.address) return;
    try {
      await navigator.clipboard.writeText(p.address.replace(/^https?:\/\//, ''));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const host = p.address?.replace(/^https?:\/\//, '') ?? null;
  const [label, ...rest] = host ? host.split('.') : [p.code];

  return (
    <section className="brand-tab" aria-labelledby="brand-h">
      <header className="set-head">
        <h2 id="brand-h">Branding</h2>
        <p>The name, logo and colour everyone sees, and the web address they sign in at.</p>
      </header>

      {p.firstRun && !saved && (
        <p className="notice brand-note">
          <b className="brand-kicker">First step</b>
          Two-step sign-in is on. Choose how your organization looks, and your portal opens.
        </p>
      )}
      {saved && (
        <p className="notice ok brand-note" role="status">
          <b className="brand-kicker">Saved</b>
          {p.firstRun
            ? 'Your branding is live. Opening your portal…'
            : 'Your branding is live. The page refreshed and the card at the top of the menu now shows it. Everyone sees it from their next page.'}
        </p>
      )}

      <form className="brand-grid" onSubmit={save} noValidate={false}>
        <div className="brand-fields">
          <label className="brand-field">
            Name everyone sees
            <input
              name="displayName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={100}
              required
              disabled={!p.manage}
              autoComplete="organization"
            />
          </label>

          <div className="brand-field">
            <span className="brand-label">Logo</span>
            <div className="brand-logo-row">
              <span className="brand-tile" style={{ background: logoSrc ? 'var(--sheet)' : color }}>
                {logoSrc ? (
                  // biome-ignore lint/performance/noImgElement: a local preview or the organization's own logo from our API
                  <img src={logoSrc} alt="" onError={() => setLogoBroken(true)} />
                ) : (
                  <i aria-hidden="true">{shown.charAt(0).toUpperCase()}</i>
                )}
              </span>
              {p.manage && (
                <div className="brand-logo-actions">
                  <div className="row">
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => picker.current?.click()}
                    >
                      {logoSrc ? 'Replace logo' : 'Choose a file'}
                    </button>
                    {(p.hasLogo || file) && logoSrc && (
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={() => {
                          setFile(null);
                          setRemoveLogo(true);
                          if (picker.current) picker.current.value = '';
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <small className="hint">
                    PNG or JPEG, up to 500 KB. Printed on vouchers too. Without one, the first
                    letter of the name is shown.
                  </small>
                  <input
                    ref={picker}
                    type="file"
                    hidden
                    accept="image/png,image/jpeg"
                    aria-label="Logo file"
                    onChange={(e) => pickFile(e.target.files?.[0])}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="brand-field">
            <span className="brand-label" id="brand-colour">
              Colour
            </span>
            <fieldset className="brand-swatches" aria-labelledby="brand-colour">
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={c === color ? 'swatch on' : 'swatch'}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  aria-pressed={c === color}
                  disabled={!p.manage}
                  onClick={() => chooseColor(c)}
                />
              ))}
              <input
                type="color"
                className="brand-picker"
                value={color}
                aria-label="Pick another colour"
                disabled={!p.manage}
                onChange={(e) => chooseColor(e.target.value)}
              />
              <input
                className="brand-hex"
                value={hex}
                onChange={(e) => typeHex(e.target.value)}
                aria-label="Colour as #rrggbb"
                pattern="#[0-9a-fA-F]{6}"
                maxLength={7}
                spellCheck={false}
                disabled={!p.manage}
              />
            </fieldset>
            <small className="hint">
              A band on the app bar and the sign-in card. Buttons and text keep their usual colours
              so everything stays readable.
            </small>
          </div>

          <div className="brand-field">
            <span className="brand-label">Web address</span>
            {host ? (
              <>
                <div className="brand-address">
                  <a href={p.address ?? undefined} target="_blank" rel="noreferrer">
                    <strong>{label}</strong>
                    {rest.length > 0 && <span>.{rest.join('.')}</span>}
                  </a>
                  <button type="button" className="link-button" onClick={copy}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <small className="hint">
                  This is where your students, parents, teachers and staff sign in. It comes from
                  your organization code and cannot be changed.
                </small>
                <small className="hint">
                  Edura takes you to this address by itself, and you stay signed in.
                </small>
              </>
            ) : (
              <small className="hint">
                Your own web address (your organization code, then Edura’s domain) switches on when
                Edura’s domain is connected. Until then everyone signs in at Edura’s main address
                with the code <strong>{p.code}</strong>.
              </small>
            )}
          </div>
        </div>

        <aside className="brand-preview" aria-label="How it looks">
          <p className="brand-label">How it looks · updates as you type</p>
          <div className="brand-card">
            <div className="brand-band" style={{ background: color }} />
            <div className="brand-card-body">
              <div className="brand-id">
                <span
                  className="brand-mini"
                  style={{ background: logoSrc ? 'var(--sheet)' : color }}
                >
                  {logoSrc ? (
                    // biome-ignore lint/performance/noImgElement: the same preview image as above
                    <img src={logoSrc} alt="" />
                  ) : (
                    <i aria-hidden="true">{shown.charAt(0).toUpperCase()}</i>
                  )}
                </span>
                <strong>{shown}</strong>
              </div>
              <p>Sign in to your register</p>
              <span className="brand-fake">Email or username</span>
              <span className="brand-fake">Password</span>
              <span className="brand-fake-btn" style={{ background: 'var(--chalkboard)' }}>
                Sign in
              </span>
            </div>
          </div>
          <p className="brand-label">App bar, every signed-in page</p>
          <div className="brand-bar">
            <span
              className="brand-mini small"
              style={{ background: logoSrc ? 'var(--sheet)' : color }}
            >
              {logoSrc ? (
                // biome-ignore lint/performance/noImgElement: the same preview image as above
                <img src={logoSrc} alt="" />
              ) : (
                <i aria-hidden="true">{shown.charAt(0).toUpperCase()}</i>
              )}
            </span>
            <strong>{shown}</strong>
            <span className="brand-avatar">SA</span>
          </div>
          <div className="brand-rule" style={{ background: color }} />
          <p className="hand-note">this is what a student sees</p>
        </aside>

        {error && (
          <p role="alert" className="alert error brand-error">
            {error}
          </p>
        )}

        {p.manage ? (
          <div className="brand-actions">
            <button
              type="submit"
              className="btn"
              disabled={busy || !name.trim() || !HEX.test(color)}
            >
              {busy ? 'Saving…' : p.firstRun ? 'Save and open my portal' : 'Save branding'}
            </button>
            <p className="hand-note">
              {p.firstRun
                ? 'you can change all of this later in Admin › Settings › Branding'
                : 'changes show on the very next page, for everyone'}
            </p>
          </div>
        ) : (
          <p className="notice brand-error">You can see the branding but not change it.</p>
        )}
      </form>
    </section>
  );
}
