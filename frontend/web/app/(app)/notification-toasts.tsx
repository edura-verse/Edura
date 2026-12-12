'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { send } from '../../lib/client';
import { play } from '../../lib/sounds';
import { Icon } from '../icons';
import { useView } from '../url-mask';

interface Note {
  id: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
}

const SEEN = 'edura_notes_seen';
const POLL_MS = 30_000;
const SHOW_MS = 8_000;

// Ids already shown as a pop-up, so a refresh or a new tab does not repeat them.
function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function saveSeen(ids: Set<string>) {
  try {
    localStorage.setItem(SEEN, JSON.stringify([...ids].slice(-200)));
  } catch {}
}

/**
 * Pops up new notifications as they arrive and reports the unread count to the bell.
 * ponytail: polls every 30 s while the tab is visible; move to server push if that load matters.
 */
export function NotificationToasts({ onUnread }: { onUnread: (n: number) => void }) {
  const router = useRouter();
  const view = useView();
  const [toasts, setToasts] = useState<Note[]>([]);

  const check = useCallback(async () => {
    try {
      const r = await fetch('/api/communications/notifications/unread', {
        credentials: 'same-origin',
      });
      if (!r.ok) return;
      const { unread } = (await r.json()) as { unread: number };
      onUnread(unread);
      if (!unread) return;
      const list = await fetch('/api/communications/notifications', { credentials: 'same-origin' });
      if (!list.ok) return;
      const seen = loadSeen();
      const fresh = ((await list.json()) as Note[]).filter((n) => !n.read && !seen.has(n.id));
      if (!fresh.length) return;
      for (const n of fresh) seen.add(n.id);
      saveSeen(seen);
      play('notification');
      setToasts((t) => [...fresh.slice(0, 3), ...t].slice(0, 3));
    } catch {}
  }, [onUnread]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-check on every navigation
  useEffect(() => {
    void check();
  }, [view, check]);
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === 'visible' && void check(), POLL_MS);
    const back = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', back);
    };
  }, [check]);
  useEffect(() => {
    if (!toasts.length) return;
    const id = setTimeout(() => setToasts((t) => t.slice(0, -1)), SHOW_MS);
    return () => clearTimeout(id);
  }, [toasts]);

  const dismiss = (id: string) => setToasts((t) => t.filter((n) => n.id !== id));
  const open = async (n: Note) => {
    dismiss(n.id);
    await send('POST', `/communications/notifications/${n.id}/read`);
    router.push(n.link ?? '/communications/inbox');
  };

  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((n) => (
        <div key={n.id} className="toast">
          <span className="toast-ico" aria-hidden="true">
            <Icon name="bell" size={18} />
          </span>
          <button type="button" className="toast-body" onClick={() => open(n)}>
            <strong>{n.title}</strong>
            <span>{n.body}</span>
          </button>
          <button
            type="button"
            className="toast-x"
            aria-label="Dismiss"
            onClick={() => dismiss(n.id)}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
