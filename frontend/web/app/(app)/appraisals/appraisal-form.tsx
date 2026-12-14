'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface Side {
  rating: number;
  comment: string | null;
  evidenceUrl: string | null;
}
export interface AppraisalDetail {
  id: string;
  cycle: { name: string; periodStart: string; periodEnd: string; status: string };
  name: string;
  reviewer: string | null;
  status: string;
  locked: boolean;
  selfComment: string | null;
  reviewerComment: string | null;
  scoreBps: number | null;
  criteria: {
    id: string;
    name: string;
    description: string | null;
    weightBps: number;
    self: Side | null;
    reviewer: Side | null;
  }[];
}

const LEVELS = [
  { v: 1, t: 'Poor' },
  { v: 2, t: 'Fair' },
  { v: 3, t: 'Good' },
  { v: 4, t: 'Very good' },
  { v: 5, t: 'Outstanding' },
];

/**
 * One appraisal. `mode` says whose side is edited: the person's own self-assessment, or the
 * reviewer's. The other side is shown read-only where the server lets it be seen. Saving keeps
 * a draft; the last button sends it on and locks that side.
 */
export function AppraisalForm({
  detail,
  mode,
}: {
  detail: AppraisalDetail;
  mode: 'self' | 'review';
}) {
  const router = useRouter();
  const mine = (c: AppraisalDetail['criteria'][number]) => (mode === 'self' ? c.self : c.reviewer);
  const editable =
    !detail.locked &&
    detail.cycle.status === 'open' &&
    detail.status === (mode === 'self' ? 'self_pending' : 'review_pending');
  const [ratings, setRatings] = useState<
    Record<string, { rating?: number; comment: string; evidenceUrl: string }>
  >(
    Object.fromEntries(
      detail.criteria.map((c) => [
        c.id,
        {
          rating: mine(c)?.rating,
          comment: mine(c)?.comment ?? '',
          evidenceUrl: mine(c)?.evidenceUrl ?? '',
        },
      ]),
    ),
  );
  const [comment, setComment] = useState(
    (mode === 'self' ? detail.selfComment : detail.reviewerComment) ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (id: string, patch: Partial<(typeof ratings)[string]>) =>
    setRatings((r) => ({ ...r, [id]: { ...(r[id] as (typeof ratings)[string]), ...patch } }));

  async function save(finish: boolean) {
    setBusy(true);
    setMsg(null);
    const body = {
      ratings: detail.criteria.flatMap((c) => {
        const r = ratings[c.id];
        if (!r?.rating) return [];
        return [
          {
            criterionId: c.id,
            rating: r.rating,
            ...(r.comment.trim() ? { comment: r.comment.trim() } : {}),
            ...(r.evidenceUrl.trim() ? { evidenceUrl: r.evidenceUrl.trim() } : {}),
          },
        ];
      }),
      ...(comment.trim() ? { comment: comment.trim() } : {}),
      ...(mode === 'self' ? { submit: finish } : { complete: finish }),
    };
    const res = await send(
      'PUT',
      mode === 'self' ? `/me/appraisals/${detail.id}/self` : `/appraisals/review/${detail.id}`,
      body,
    );
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data) });
    setMsg({ ok: true, text: finish ? 'Sent.' : 'Draft saved.' });
    if (finish) router.push(mode === 'self' ? '/appraisals' : '/appraisals');
    else router.refresh();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
  }

  return (
    <form onSubmit={onSubmit} className="stack">
      {detail.criteria.map((c) => (
        <fieldset key={c.id} className="card card-body form" disabled={!editable || busy}>
          <legend>
            {c.name} <small className="muted">({c.weightBps / 100}% of the score)</small>
          </legend>
          {c.description && <p className="hint">{c.description}</p>}
          {mode === 'review' && c.self && (
            <p className="hint">
              Their self-rating: <strong>{LEVELS.find((l) => l.v === c.self?.rating)?.t}</strong> (
              {c.self.rating}/5)
              {c.self.comment && `, "${c.self.comment}"`}
              {c.self.evidenceUrl && (
                <>
                  {' '}
                  <a href={c.self.evidenceUrl} target="_blank" rel="noopener noreferrer nofollow">
                    evidence
                  </a>
                </>
              )}
            </p>
          )}
          {mode === 'self' && detail.status === 'completed' && c.reviewer && (
            <p className="hint">
              Reviewer's rating:{' '}
              <strong>{LEVELS.find((l) => l.v === c.reviewer?.rating)?.t}</strong> (
              {c.reviewer.rating}/5)
              {c.reviewer.comment && `, "${c.reviewer.comment}"`}
            </p>
          )}
          <div className="row" role="radiogroup" aria-label={`${c.name} rating`}>
            {LEVELS.map((l) => (
              <label key={l.v} className="check">
                <input
                  type="radio"
                  name={`r-${c.id}`}
                  checked={ratings[c.id]?.rating === l.v}
                  onChange={() => set(c.id, { rating: l.v })}
                />
                {l.v} {l.t}
              </label>
            ))}
          </div>
          <label>
            Comment
            <textarea
              rows={2}
              maxLength={500}
              value={ratings[c.id]?.comment ?? ''}
              onChange={(e) => set(c.id, { comment: e.target.value })}
            />
          </label>
          <label>
            Evidence link (optional)
            <input
              type="url"
              maxLength={500}
              placeholder="https://"
              value={ratings[c.id]?.evidenceUrl ?? ''}
              onChange={(e) => set(c.id, { evidenceUrl: e.target.value })}
            />
          </label>
        </fieldset>
      ))}
      <label className="card card-body form">
        {mode === 'self' ? 'Your overall comment' : 'Overall comment'}
        <textarea
          rows={3}
          maxLength={2000}
          value={comment}
          disabled={!editable || busy}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      {mode === 'review' && detail.selfComment && (
        <p className="hint">Their own comment: {detail.selfComment}</p>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'alert ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      {editable ? (
        <div className="row">
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => save(false)}
          >
            Save draft
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  mode === 'self'
                    ? 'Send your self-assessment to your reviewer? You cannot change it afterwards.'
                    : 'Complete this review? The score is calculated and the person can see it.',
                )
              )
                save(true);
            }}
          >
            {mode === 'self' ? 'Send to my reviewer' : 'Complete review'}
          </button>
        </div>
      ) : (
        <p className="hint">
          {detail.locked || detail.cycle.status === 'closed'
            ? 'This cycle is closed: the appraisal can no longer change.'
            : detail.status === 'completed'
              ? 'This appraisal is complete.'
              : mode === 'self'
                ? 'Your self-assessment has been sent.'
                : 'Waiting for the person to send their self-assessment.'}
        </p>
      )}
    </form>
  );
}
