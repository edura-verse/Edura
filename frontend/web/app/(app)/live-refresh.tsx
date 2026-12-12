'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { play } from '../../lib/sounds';

/** Even with the stream open, re-read this often: a proxy that buffers events cannot hide them for long. */
const SAFETY_MS = 60_000;

/** Every live event, for parts of the page that react without a re-read (the "typing…" line). */
export const LIVE_EVENT = 'edura:live';
export interface LiveEvent {
  threadId?: string;
  typing?: true;
  /** My own message, echoed to my other tabs: no sound. */
  mine?: true;
}

/**
 * Re-reads the page the moment one of my conversations gets a message (server-sent events from
 * /api/messages/stream). While the stream is down or refused, falls back to re-reading every
 * `seconds`, as the chat pages did before.
 */
export function LiveRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    let soon: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      last = Date.now();
      router.refresh();
    };
    const es = new EventSource('/api/messages/stream');
    let opened = false;
    es.onopen = () => {
      if (opened) refresh(); // a reconnect: catch up on anything sent while it was down
      opened = true;
    };
    es.onmessage = (m?: MessageEvent) => {
      let e: LiveEvent = {};
      try {
        e = JSON.parse(m?.data ?? '{}');
      } catch {}
      window.dispatchEvent(new CustomEvent(LIVE_EVENT, { detail: e }));
      if (e.typing) return; // nothing changed on the server
      if (!e.mine) play('receive');
      clearTimeout(soon); // a group message can arrive as a burst: one refresh
      soon = setTimeout(refresh, 150);
    };
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const wait = es.readyState === EventSource.OPEN ? SAFETY_MS : seconds * 1000;
      if (Date.now() - last >= wait) refresh();
    }, seconds * 1000);
    return () => {
      es.close();
      clearInterval(id);
      clearTimeout(soon);
    };
  }, [router, seconds]);
  return null;
}
