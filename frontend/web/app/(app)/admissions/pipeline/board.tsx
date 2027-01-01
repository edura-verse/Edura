'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { fmtDate } from '../../../../lib/format';
import { Pill } from '../../ui';
import s from '../admissions.module.css';
import { StageDialog, type StageMove } from '../stage-dialog';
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
 * "Move to" list that works by keyboard and screen reader. Both go through `move`, and both offer
 * every column: approving and not offering record a decision, Enrolled opens the enrolment form, and
 * moving a decided enquiry back cancels its decision; each of those asks first.
 */
export function Board({ columns, manage }: { columns: Column[]; manage: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<StageMove | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const canEnrol = (card: Enquiry) => card.stageKind === 'approved' && !card.studentId;
  const refuse = (card: Enquiry, why: string) =>
    setMsg({ ok: false, text: `${card.childName}: ${why}` });

  async function move(card: Enquiry, to: Column) {
    if (to.id === card.stageId) return;
    setMsg(null);
    const who = { id: card.id, childName: card.childName };
    if (card.proposedDecision) return refuse(card, 'a decision is already waiting for approval.');
    if (to.kind === 'enrolled') {
      if (canEnrol(card)) return router.push(`/admissions/enquiries/${card.id}/enrol`);
      return refuse(card, 'approve the enquiry first; then it can be enrolled.');
    }
    if (to.kind === 'approved' || to.kind === 'rejected') {
      if (card.stageKind !== 'open')
        return refuse(card, 'move the enquiry back to an open stage first, then decide again.');
      return setAsk(
        to.kind === 'approved' ? { ...who, kind: 'approve' } : { ...who, kind: 'reject' },
      );
    }
    if (to.kind === 'open' && card.decision)
      return setAsk({
        ...who,
        kind: 'reopen',
        decision: card.decision,
        stageId: to.id,
        stageName: to.name,
      });
    const r = await send('POST', `/admissions/enquiries/${card.id}/stage`, { stageId: to.id });
    if (r.ok) setMsg({ ok: true, text: `${card.childName} moved to ${to.name}.` });
    else refuse(card, messageFor(r.data));
    // Read the board again either way, so a card is only ever shown where the server has it.
    router.refresh();
  }

  /** How a column reads in one card's "Move to" list, and whether it can be picked. */
  function choice(card: Enquiry, c: Column) {
    if (c.id === card.stageId) return { label: c.name, off: false };
    if (c.kind === 'enrolled')
      return canEnrol(card)
        ? { label: `${c.name}…`, off: false }
        : { label: `${c.name} (approve first)`, off: true };
    if (c.kind === 'approved' || c.kind === 'rejected')
      return card.stageKind === 'open'
        ? { label: `${c.name}…`, off: false }
        : { label: `${c.name} (reopen first)`, off: true };
    return { label: c.kind === 'open' && card.decision ? `${c.name}…` : c.name, off: false };
  }

  const byId = new Map(columns.flatMap((c) => c.cards.map((x) => [x.id, x] as const)));
  return (
    <>
      <p
        role={msg?.ok === false ? 'alert' : 'status'}
        aria-live="polite"
        className={msg ? (msg.ok ? 'notice-ok' : 'alert') : 'muted'}
      >
        {msg?.text ?? (manage ? '' : 'You can look at the pipeline but not change it.')}
      </p>
      <StageDialog
        move={ask}
        onClose={() => setAsk(null)}
        onDone={(text) => {
          setAsk(null);
          setMsg({ ok: true, text });
          router.refresh();
        }}
      />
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
                draggable={manage && c.kind !== 'enrolled' && !card.proposedDecision}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', card.id);
                  setDragging(card.id);
                }}
                onDragEnd={() => setDragging(null)}
              >
                {/* Not draggable itself, so dragging the name moves the card, not the link. */}
                <Link draggable={false} href={`/admissions/enquiries/${card.id}`}>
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
                      {columns.map((m) => {
                        const o = choice(card, m);
                        return (
                          <option key={m.id} value={m.id} disabled={o.off}>
                            {o.label}
                          </option>
                        );
                      })}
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
