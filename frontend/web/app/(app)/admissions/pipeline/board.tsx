'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { fmtDate } from '../../../../lib/format';
import { Pill } from '../../ui';
import s from '../admissions.module.css';
import type { Enquiry } from '../ui';

interface Column {
  id: string;
  name: string;
  kind: Enquiry['stageKind'];
  total: number;
  cards: Enquiry[];
}

/**
 * The pipeline. Cards can be dragged between columns with a mouse, and every card also has a plain
 * "Move to" list that works by keyboard and screen reader (the same request either way). Approving,
 * rejecting and enrolling have their own steps on the enquiry, so those columns are not drop targets.
 */
export function Board({ columns, manage }: { columns: Column[]; manage: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const movable = columns.filter((c) => c.kind === 'open' || c.kind === 'withdrawn');

  async function move(card: Enquiry, to: Column) {
    if (to.id === card.stageId) return;
    if (to.kind === 'approved' || to.kind === 'rejected')
      return setMsg({
        ok: false,
        text: `${card.childName}: open the enquiry and use Approve or Reject (a decision needs its own step).`,
      });
    if (to.kind === 'enrolled')
      return setMsg({
        ok: false,
        text: `${card.childName}: open the approved enquiry and use Enrol as a student.`,
      });
    setMsg(null);
    const r = await send('POST', `/admissions/enquiries/${card.id}/stage`, { stageId: to.id });
    if (r.ok) {
      setMsg({ ok: true, text: `${card.childName} moved to ${to.name}.` });
      router.refresh();
    } else setMsg({ ok: false, text: `${card.childName}: ${messageFor(r.data)}` });
  }

  const byId = new Map(columns.flatMap((c) => c.cards.map((x) => [x.id, x] as const)));
  return (
    <>
      <p
        role={msg?.ok === false ? 'alert' : 'status'}
        aria-live="polite"
        className={msg ? (msg.ok ? 'notice-ok' : 'alert') : 'muted'}
      >
        {msg?.text ??
          (manage
            ? 'Drag a card to another column, or use the "Move to" list on a card.'
            : 'You can look at the pipeline but not change it.')}
      </p>
      <div className={s.board}>
        {columns.map((c) => (
          <section
            key={c.id}
            className={`${s.column} ${over === c.id ? s.over : ''}`}
            aria-label={`${c.name}, ${c.total} enquiries`}
            onDragOver={(e) => {
              if (manage && dragging) {
                e.preventDefault();
                setOver(c.id);
              }
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const card = byId.get(e.dataTransfer.getData('text/plain'));
              if (card && manage) void move(card, c);
            }}
          >
            <h2>
              <span>{c.name}</span>
              <Pill>{c.total}</Pill>
            </h2>
            {c.cards.map((card) => (
              <article
                key={card.id}
                className={`${s.card} ${dragging === card.id ? s.dragging : ''}`}
                draggable={manage}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', card.id);
                  setDragging(card.id);
                }}
                onDragEnd={() => setDragging(null)}
              >
                <Link href={`/admissions/enquiries/${card.id}`}>
                  <strong>{card.childName}</strong>
                </Link>
                <small className="muted">
                  {card.desiredClass ? `${card.desiredClass} · ` : ''}
                  {card.guardianName}
                </small>
                {card.nextFollowUpOn && (
                  <small>
                    Follow-up {fmtDate(card.nextFollowUpOn)}{' '}
                    {card.overdue && <Pill tone="danger">Overdue</Pill>}
                  </small>
                )}
                {card.proposedDecision && <Pill tone="warn">Waiting for approval</Pill>}
                {manage && c.kind !== 'enrolled' && !card.proposedDecision && (
                  <label>
                    <span className="hint">Move to</span>
                    <select
                      aria-label={`Move ${card.childName} to another stage`}
                      value={card.stageId}
                      onChange={(e) => {
                        const to = columns.find((x) => x.id === e.target.value);
                        if (to) void move(card, to);
                      }}
                    >
                      {movable.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                      {!movable.some((m) => m.id === card.stageId) && (
                        <option value={card.stageId}>{c.name} (use the enquiry)</option>
                      )}
                    </select>
                  </label>
                )}
              </article>
            ))}
            {c.total > c.cards.length && (
              <Link className="muted" href={`/admissions/enquiries?stage=${c.id}&view=all`}>
                and {c.total - c.cards.length} more…
              </Link>
            )}
            {c.cards.length === 0 && <p className="muted">Nothing here.</p>}
          </section>
        ))}
      </div>
    </>
  );
}
