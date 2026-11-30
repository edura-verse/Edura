'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './ads.css';

/**
 * Full-screen sponsored ad shown before a menu feature opens (Basic and Standard plans). Tapping
 * anywhere but Skip opens the sponsor in a new tab; either way the feature then opens here.
 * The Skip button stays finger-sized: a hard-to-hit Skip makes accidental clicks, which ad
 * networks treat as invalid traffic.
 */
export function AdInterstitial({
  link,
  feature,
  onDone,
}: {
  link: string;
  feature: string;
  onDone: () => void;
}) {
  const skip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    skip.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onDone();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onDone]);

  return createPortal(
    <div className="ad-wall" role="dialog" aria-modal="true" aria-label="Advertisement">
      <a
        className="ad-area"
        href={link}
        target="_blank"
        rel="noopener noreferrer sponsored"
        // After the browser has opened the new tab; removing the link mid-click can cancel it.
        onClick={() => setTimeout(onDone, 0)}
      >
        <span className="ad-tag">Advertisement</span>
        <strong>Sponsored</strong>
        <span>Tap anywhere to visit our sponsor.</span>
        <small>{feature} opens when you come back. Enterprise plans have no ads.</small>
      </a>
      <button ref={skip} type="button" className="ad-skip" onClick={onDone}>
        Skip ✕
      </button>
    </div>,
    document.body,
  );
}
