'use client';

import { useEffect } from 'react';
import { play } from '../../lib/sounds';

const TOGGLE = '[role="switch"], input[type="checkbox"], input[type="radio"]';

/**
 * The on/off sound for switches and check boxes, for the whole signed-in app from one place.
 * Buttons and saves stay silent (owner, 2026-12-12); notifications, messages and the games play
 * their own sounds.
 */
export function UiSounds() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = (e.target as Element | null)?.closest?.(TOGGLE);
      if (!t || t.matches(':disabled, [aria-disabled="true"]')) return;
      if (t instanceof HTMLInputElement) play(t.checked ? 'toggle-on' : 'toggle-off');
      else play(t.getAttribute('aria-checked') === 'true' ? 'toggle-off' : 'toggle-on');
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  return null;
}
