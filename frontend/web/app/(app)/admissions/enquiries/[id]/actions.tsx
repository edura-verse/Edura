'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { DateInput } from '../../../../date-input';
import { FileField } from '../../../file-field';
import { StageDialog, type StageMove } from '../../stage-dialog';
import { DOC_TYPES } from '../../ui';

/** Moves an enquiry to another open stage (or Withdrawn). Approve / reject is the Decision card. */
export function MoveStage({
  id,
  childName,
  current,
  decision,
  stages,
}: {
  id: string;
  childName: string;
  current: string;
  /** Set once approved or not offered: moving back to an open stage cancels it, so it asks first. */
  decision: 'approved' | 'rejected' | null;
  stages: { id: string; name: string; kind: string }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [ask, setAsk] = useState<StageMove | null>(null);
  const [busy, setBusy] = useState(false);
  // An approved or refused enquiry is in none of these stages: nothing is picked for the person.
  const here = stages.some((s) => s.id === current) ? current : '';
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = stages.find((s) => s.id === f.get('stageId'));
    if (!to) return;
    const note = String(f.get('note') ?? '').trim() || undefined;
    setMsg(null);
    if (decision && to.kind === 'open')
      return setAsk({
        id,
        childName,
        kind: 'reopen',
        decision,
        stageId: to.id,
        stageName: to.name,
        note,
      });
    setBusy(true);
    const r = await send('POST', `/admissions/enquiries/${id}/stage`, { stageId: to.id, note });
    setBusy(false);
    if (r.ok) router.refresh();
    else setMsg(messageFor(r.data));
  }
  return (
    <>
      <form className="form" onSubmit={go}>
        {decision && (
          <p className="muted">
            Moving back to an earlier stage cancels the{' '}
            {decision === 'approved' ? 'approval' : 'refusal'}.
          </p>
        )}
        <label>
          Move to
          <select key={current} name="stageId" defaultValue={here} required>
            {!here && (
              <option value="" disabled>
                Choose a stage
              </option>
            )}
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Note <span className="hint">(optional)</span>
          <input name="note" maxLength={500} />
        </label>
        {msg && (
          <p role="alert" className="alert">
            {msg}
          </p>
        )}
        <div className="row">
          <button className="btn secondary" type="submit" disabled={busy}>
            {busy ? 'Moving…' : 'Move'}
          </button>
        </div>
      </form>
      <StageDialog
        move={ask}
        onClose={() => setAsk(null)}
        onDone={() => {
          setAsk(null);
          router.refresh();
        }}
      />
    </>
  );
}

/** Approve or reject. With decision approval on, this proposes and a second person decides. */
export function DecisionPanel({ id }: { id: string }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function decide(decision: 'approve' | 'reject') {
    if (decision === 'reject' && !note.trim()) {
      setMsg({ ok: false, text: 'Give a reason before rejecting.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    const r = await send('POST', `/admissions/enquiries/${id}/decision`, {
      decision,
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: messageFor(r.data) });
    setMsg({
      ok: true,
      text:
        r.data.status === 'pending_approval'
          ? 'Sent for approval. The enquiry stays where it is until someone else approves it.'
          : 'Decision recorded.',
    });
    router.refresh();
  }
  return (
    <div className="form">
      <label>
        Note <span className="hint">(needed to reject)</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => decide('approve')}>
          Approve
        </button>
        <button
          type="button"
          className="btn secondary danger-text"
          disabled={busy}
          onClick={() => decide('reject')}
        >
          Reject
        </button>
      </div>
    </div>
  );
}

/** Subject scores for an entrance test: a row per subject, added as needed. */
export function AssessmentForm({ id }: { id: string }) {
  const router = useRouter();
  const [rows, setRows] = useState([0]);
  const [next, setNext] = useState(1);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const scores = rows
      .map((k) => ({
        subject: String(f.get(`s${k}`) ?? '').trim(),
        score: Number(f.get(`m${k}`)),
        outOf: Number(f.get(`o${k}`)),
      }))
      .filter((s) => s.subject);
    setBusy(true);
    setMsg(null);
    const r = await send('POST', `/admissions/enquiries/${id}/assessments`, {
      heldOn: f.get('heldOn'),
      result: f.get('result'),
      notes: String(f.get('notes') ?? '').trim() || undefined,
      scores,
    });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: messageFor(r.data) });
    setMsg({ ok: true, text: 'Assessment saved.' });
    form.reset();
    setRows([0]);
    router.refresh();
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Date held
        <DateInput name="heldOn" required />
      </label>
      <fieldset className="choice">
        <legend>Scores</legend>
        {rows.map((k, i) => (
          <div className="row wrap" key={k}>
            <label>
              Subject
              <input name={`s${k}`} maxLength={60} placeholder={i === 0 ? 'Maths' : ''} />
            </label>
            <label>
              Marks
              <input name={`m${k}`} type="number" min={0} max={1000} step={1} defaultValue={0} />
            </label>
            <label>
              Out of
              <input name={`o${k}`} type="number" min={1} max={1000} step={1} defaultValue={100} />
            </label>
          </div>
        ))}
        <button
          type="button"
          className="btn secondary small"
          onClick={() => {
            setRows([...rows, next]);
            setNext(next + 1);
          }}
        >
          Add a subject
        </button>
      </fieldset>
      <label>
        Result
        <select name="result" defaultValue="pending">
          <option value="pending">Result not in yet</option>
          <option value="pass">Passed</option>
          <option value="waitlist">Waitlisted</option>
          <option value="fail">Did not pass</option>
        </select>
      </label>
      <label>
        Notes <span className="hint">(optional)</span>
        <textarea name="notes" maxLength={1000} rows={2} />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save assessment'}
        </button>
      </div>
    </form>
  );
}

/** One scan or photo: the server checks what it really is (PNG, JPEG, GIF, WebP or PDF). */
export function UploadDoc({ id }: { id: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function up(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get('file');
    if (!(file instanceof File) || !file.size)
      return setMsg({ ok: false, text: 'Choose a file first.' });
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/admissions/enquiries/${id}/documents?type=${encodeURIComponent(String(f.get('type')))}&name=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        },
      );
      const data = (await res.json().catch(() => ({}))) as { code?: string };
      if (res.ok) {
        setMsg({ ok: true, text: 'Document added.' });
        form.reset();
        router.refresh();
      } else
        setMsg({
          ok: false,
          text: messageFor(data, {
            UNSUPPORTED_MEDIA_TYPE: 'Use a PNG, JPEG, GIF or WebP picture, or a PDF.',
            PAYLOAD_TOO_LARGE: 'That file is too large (pictures up to 5 MB, PDFs up to 8 MB).',
          }),
        });
    } catch {
      setMsg({ ok: false, text: messageFor('NETWORK') });
    }
    setBusy(false);
  }
  return (
    <form className="form" onSubmit={up}>
      <label>
        What is it?
        <select name="type" defaultValue="b_form">
          {DOC_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        File
        <FileField
          name="file"
          accept="image/png,image/jpeg,image/gif,image/webp,application/pdf"
          required
        />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Uploading…' : 'Add document'}
        </button>
      </div>
    </form>
  );
}
