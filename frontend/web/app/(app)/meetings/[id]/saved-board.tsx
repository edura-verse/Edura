'use client';

import { useEffect, useState } from 'react';
import type { Board } from '../../../../lib/board';
import { Whiteboard } from '../../meet/whiteboard';

/** The meeting's whiteboard as it was saved, to look at and download (PNG or PDF). */
export function SavedBoard({ meetingId, title }: { meetingId: string; title: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  useEffect(() => {
    void fetch(`/api/meetings/${meetingId}/board`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { objects: Board } | null) => setBoard(b?.objects ?? {}));
  }, [meetingId]);
  if (!board) return null;
  return (
    <section className="card">
      <header className="card-head">
        <h2>Whiteboard</h2>
      </header>
      <div className="card-body">
        {Object.keys(board).length ? (
          <div className="mt-saved-board">
            <Whiteboard
              meetingId={meetingId}
              title={title}
              me=""
              host={false}
              canEdit={false}
              saved={board}
            />
          </div>
        ) : (
          <p className="muted">Nothing was drawn on the whiteboard.</p>
        )}
      </div>
    </section>
  );
}
