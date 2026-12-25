'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import './cookie-notice.css';

/** Set once the notice has been dismissed; also listed on the Cookies section of /how-it-works. */
export const COOKIE_NOTICE = 'edura_cookie_notice';
const ONE_YEAR_S = 365 * 24 * 60 * 60;

const seen = () => document.cookie.split('; ').some((c) => c.startsWith(`${COOKIE_NOTICE}=`));

function remember() {
  const secure = location.protocol === 'https:' ? '; secure' : '';
  // biome-ignore lint/suspicious/noDocumentCookie: one fixed, non-sensitive cookie; cookieStore is not universal
  document.cookie = `${COOKIE_NOTICE}=1; path=/; max-age=${ONE_YEAR_S}; samesite=lax${secure}`;
}

/**
 * The cookie notice (Figma "edura": Kit/Cookie notice; overlays O20-O22). Edura sets only the cookies
 * it needs to work (sign-in, the open page, the free-trial band) and no analytics or advertising
 * cookies, so there is nothing to accept or reject (pages that are not Edura's, such as the sponsored
 * pages on the Basic and Standard plans, are covered on the list): "Got it" just stops the notice coming back for a year, and so
 * does opening the list ("Which cookies?"), which would otherwise sit over the end of that list.
 *
 * Client-only on purpose: it reads document.cookie after hydration, so no page has to become
 * dynamic for it, and a fixed-position element adds no layout shift. It never takes focus, and it
 * sits below the Rahbar panel (z-index 30 < 40).
 */
export function CookieNotice({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!seen()) setOpen(true);
  }, []);
  if (!open) return null;
  const dismiss = () => {
    remember();
    setOpen(false);
  };
  return (
    <section className={`cookie-note ${className}`} aria-label="Cookie notice">
      <div className="cn-text">
        <p className="cn-head">
          <span className="cn-kicker">Cookies</span>
          <span className="cn-note">no tracking cookies</span>
        </p>
        <p className="cn-body">
          Edura only uses the cookies it needs to keep you signed in and remember your place.
        </p>
      </div>
      <div className="cn-actions">
        <Link className="cn-link" href="/how-it-works#cookies" onClick={dismiss}>
          Which cookies?
          <Arrow />
        </Link>
        <button type="button" className="cn-btn" onClick={dismiss}>
          Got it
        </button>
      </div>
    </section>
  );
}

function Arrow() {
  return (
    <svg className="cn-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2 8h11M9 4l4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="square"
      />
    </svg>
  );
}
