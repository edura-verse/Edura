'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef } from 'react';
import { Icon } from '../icons';
import { useView } from '../url-mask';

/** Pages that work before two-step verification is on; every other app link is locked. */
const OPEN_PATHS = ['/dashboard', '/security', '/change-password'];
const isOpen = (path: string) => OPEN_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/**
 * Shown while the role still needs two-step verification. Clicking any locked feature opens this
 * pop-up instead of navigating; only "Set it up now" goes to the security page. It opens by itself
 * after every sign-in and every page refresh; "Later" quiets it only until then (it lives in this
 * component's memory, which a refresh or a new sign-in resets). The backend keeps protected data
 * locked either way. `forced` (the organization's owner, who is taken to the Security page anyway
 * before anything else) has no "Later": the only way on is to set it up.
 */
export function MfaPrompt({ forced = false }: { forced?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const later = useRef(false);
  const view = useView();
  const open = useCallback(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  // Opens by itself on arrival, unless the person chose "Later" since the last refresh or sign-in.
  // A locked page that was typed or bookmarked redirects here with ?verify=1, which always opens it.
  useEffect(() => {
    const [path, query] = view.split('?');
    if (path.startsWith('/security')) return;
    if (forced || new URLSearchParams(query).has('verify') || !later.current) open();
  }, [view, open, forced]);

  // Any click on a link to a locked feature opens the pop-up instead of leaving the page.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a) return;
      const url = new URL(a.getAttribute('href') ?? '', window.location.href);
      if (url.origin !== window.location.origin || isOpen(url.pathname)) return;
      e.preventDefault();
      e.stopPropagation(); // before Next's <Link> handler sees it
      open();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [open]);

  const notNow = () => {
    later.current = true;
    dialog.current?.close();
  };

  return (
    <dialog ref={dialog} className="modal mfa-prompt" aria-labelledby="mfa-prompt-title">
      <span className="mfa-prompt-icon" aria-hidden="true">
        <Icon name="shield" size={28} />
      </span>
      <h2 id="mfa-prompt-title">Turn on two-step verification</h2>
      <p>
        Your role looks after everyone's records and the organization's money, so Edura asks for a
        second step when you sign in. Until it's on, your dashboard figures, people, fees and
        finance stay locked.
      </p>
      <p className="mfa-prompt-how">
        It takes about two minutes with any authenticator app (Google or Microsoft Authenticator).
      </p>
      <div className="mfa-prompt-actions">
        {!forced && (
          <button type="button" className="btn ghost" onClick={notNow}>
            Later
          </button>
        )}
        <Link className="btn" href="/security" onClick={() => dialog.current?.close()}>
          Set it up now
        </Link>
      </div>
    </dialog>
  );
}
