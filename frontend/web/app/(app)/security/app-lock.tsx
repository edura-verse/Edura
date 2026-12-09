'use client';

import { useEffect, useState } from 'react';

/** The Android app's message channel (frontend/android NativeBridge.java); absent on the website. */
type EduraNative = {
  postMessage(message: string): void;
  addEventListener(type: 'message', listener: (e: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (e: MessageEvent) => void): void;
};
type LockState = { lock: boolean; possible: boolean };
const native = () => (window as { EduraNative?: EduraNative }).EduraNative;

/**
 * App lock for the Android app: asks for the phone's fingerprint, face or screen lock after two
 * minutes away. Shown only inside an app that answers {t:'lockState'} (1.1 and newer), so the website
 * and older apps never show it. It guards a shared phone; the server's own checks are unchanged.
 */
export function AppLock() {
  const [state, setState] = useState<LockState | null>(null);

  useEffect(() => {
    const n = native();
    if (!n || !navigator.userAgent.includes('EduraAndroid/')) return;
    const onMessage = (e: MessageEvent) => {
      try {
        const d = JSON.parse(String(e.data)) as Partial<LockState>;
        if (typeof d.lock === 'boolean' && typeof d.possible === 'boolean')
          setState({ lock: d.lock, possible: d.possible });
      } catch {
        // Not an app-lock reply.
      }
    };
    n.addEventListener('message', onMessage);
    n.postMessage(JSON.stringify({ t: 'lockState' }));
    return () => n.removeEventListener('message', onMessage);
  }, []);

  if (!state) return null;
  return (
    <section className="card">
      <header>
        <h2>App lock</h2>
      </header>
      <div className="card-body">
        <label>
          <input
            type="checkbox"
            checked={state.lock}
            disabled={!state.possible && !state.lock}
            onChange={(e) =>
              native()?.postMessage(JSON.stringify({ t: 'lock', on: e.target.checked }))
            }
          />{' '}
          Ask for my fingerprint, face or screen lock when I come back to the app after 2 minutes
        </label>
        {!state.possible && (
          <p className="muted">Set a screen lock on your phone first, then come back here.</p>
        )}
      </div>
    </section>
  );
}
