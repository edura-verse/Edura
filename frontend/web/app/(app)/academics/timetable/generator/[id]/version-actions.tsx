'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';

// os-s7: what a person can do with a version, by its state.
export function VersionActions({
  id,
  status,
  generationStatus,
  approvalRequestId,
  blocked,
}: {
  id: string;
  status: 'draft' | 'submitted' | 'published' | 'archived';
  generationStatus: string;
  approvalRequestId: string | null;
  /** The draft breaks a rule, so it cannot be sent. */
  blocked: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function act(
    call: () => ReturnType<typeof send>,
    done: (data: Record<string, unknown>) => string | null,
  ) {
    setBusy(true);
    setMsg(null);
    const r = await call();
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: messageFor(r.data as { code?: string }) });
    const text = done(r.data);
    if (text) setMsg({ ok: true, text });
    router.refresh();
  }
  const ready = generationStatus === 'done' || generationStatus === 'none';
  return (
    <div className="stack-sm">
      <div className="row">
        {status === 'draft' && ready && (
          <>
            <Link className="btn secondary" href={`/academics/timetable/generator/${id}/edit`}>
              Edit by hand
            </Link>
            <button
              type="button"
              className="btn"
              disabled={busy || blocked}
              title={blocked ? 'Fix the broken rules listed above first' : undefined}
              onClick={() =>
                act(
                  () => send('POST', `/timetable/versions/${id}/submit`),
                  (d) =>
                    d.status === 'published'
                      ? 'Published. Nobody else could approve it, so it went live straight away.'
                      : 'Sent for approval. It goes live when it is approved.',
                )
              }
            >
              Send for approval
            </button>
          </>
        )}
        {status === 'submitted' && (
          <>
            {approvalRequestId && (
              <Link className="btn secondary" href={`/approvals/${approvalRequestId}`}>
                See the approval
              </Link>
            )}
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() =>
                act(
                  () => send('POST', `/timetable/versions/${id}/withdraw`),
                  () => 'Taken back. It is a draft again.',
                )
              }
            >
              Take back
            </button>
          </>
        )}
        {status === 'draft' && generationStatus !== 'running' && generationStatus !== 'queued' && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              if (!window.confirm('Delete this draft? This cannot be undone.')) return;
              void send('DELETE', `/timetable/versions/${id}`).then((r) => {
                if (r.ok) router.push('/academics/timetable/generator');
                else setMsg({ ok: false, text: messageFor(r.data as { code?: string }) });
              });
            }}
          >
            Delete draft
          </button>
        )}
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'alert'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
