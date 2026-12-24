'use client';

import { useEffect } from 'react';
import { play } from '../../lib/sounds';

const TOGGLE = '[role="switch"], input[type="checkbox"], input[type="radio"]';

/** Starts the liquid-drop ball animation of a `.switch` (see globals.css); it ends on its own. */
function squash(input: HTMLInputElement) {
  if (!input.classList.contains('switch')) return;
  input.dataset.flip = ''; // restart the animation if it is flipped again mid-way
  void input.offsetWidth;
  input.dataset.flip = input.checked ? 'on' : 'off';
}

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
      if (t instanceof HTMLInputElement) {
        play(t.checked ? 'toggle-on' : 'toggle-off');
        squash(t);
      } else play(t.getAttribute('aria-checked') === 'true' ? 'toggle-off' : 'toggle-on');
    };
    const onEnd = (e: AnimationEvent) => {
      if (e.target instanceof HTMLInputElement) delete e.target.dataset.flip;
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('animationend', onEnd, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('animationend', onEnd, true);
    };
  }, []);
  return null;
}
