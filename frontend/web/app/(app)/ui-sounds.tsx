'use client';

import { useEffect } from 'react';
import { play } from '../../lib/sounds';

/** What counts as pressing something. Plain links (navigation) stay silent. */
const PRESSABLE =
  'button, [role="button"], [role="tab"], [role="switch"], a.btn, summary, input[type="checkbox"], input[type="radio"], input[type="submit"]';
/** Results the screens already show: errors are role="alert", successes the green status styles. */
const ERROR = '[role="alert"]';
const SUCCESS = '[role="status"].notice-ok, [role="status"].ok, [role="status"][class*="_ok__"]';
/** A result counts only if it appears this soon after the person did something on this page. */
const AFTER_ACT_MS = 4000;

function matchIn(el: Element, sel: string) {
  return el.matches(sel) || el.querySelector(sel) !== null;
}

/**
 * Sounds for the whole signed-in app from one place: a tick on every press, a toggle sound on
 * switches and check boxes, and success/error when a result appears after an action. Screens
 * that play their own result sounds (the games) mark themselves data-sounds="own".
 */
export function UiSounds() {
  useEffect(() => {
    let actAt = 0;
    let actPath = '';
    const acted = () => {
      actAt = Date.now();
      actPath = location.pathname;
    };

    const onClick = (e: MouseEvent) => {
      const t = (e.target as Element | null)?.closest?.(PRESSABLE);
      if (!t || t.matches(':disabled, [aria-disabled="true"]')) return;
      acted();
      if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio'))
        play(t.checked ? 'toggle-on' : 'toggle-off');
      else if (t.getAttribute('role') === 'switch')
        play(t.getAttribute('aria-checked') === 'true' ? 'toggle-off' : 'toggle-on');
      else play('press');
    };
    const onSubmit = () => acted();

    const seen = new MutationObserver((batch) => {
      if (Date.now() - actAt > AFTER_ACT_MS || location.pathname !== actPath) return;
      let error = false;
      let success = false;
      for (const m of batch)
        for (const n of m.addedNodes) {
          if (!(n instanceof Element) || n.closest('[data-sounds="own"]')) continue;
          error ||= matchIn(n, ERROR);
          success ||= matchIn(n, SUCCESS);
        }
      if (error) play('error');
      else if (success) play('success');
      if (error || success) actAt = 0; // one result sound per action
    });

    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    seen.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      seen.disconnect();
    };
  }, []);
  return null;
}
