'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { fmtDay } from '../../lib/format';
import { DateInput } from '../date-input';
import { ActionButton } from './kit';
import { Pill } from './ui';

export interface LetterRow {
  id: string;
  title: string;
  serial: string;
  issuedAt: string;
  issuedBy: string | null;
  revokedAt: string | null;
  templateKey: string;
}
export interface LetterTemplate {
  key: string;
  title: string;
  audience: 'student' | 'staff';
  body: string;
  asks: string[];
  builtIn: boolean;
  edited: boolean;
}

/** What the issuer types for the placeholders a template asks for. */
const ASK_LABEL: Record<string, string> = {
  reason: 'Reason',
  conduct: 'Conduct and character',
  leaving_date: 'Date of leaving',
  note: 'Note',
  // os-s3: HR letters
  new_designation: 'New designation',
  effective_date: 'Effective from',
  new_contract_end: 'New contract end date',
};
/** Asks that are a calendar date. */
const DATE_ASKS = ['leaving_date', 'effective_date', 'new_contract_end'];

/** Starts a PDF download (the server sends it as an attachment, so the page stays where it is). */
function download(id: string) {
  const a = document.createElement('a');
  a.href = `/api/letters/${id}/pdf`;
  a.download = '';
  a.click();
}

/**
 * Issuing a letter, on its own page (…/[userId]/letter): pick, fill, preview, edit, issue. Issuing
 * downloads the PDF and goes back to the profile (`back`).
 */
export function LetterForm({
  userId,
  audience,
  templates,
  back,
}: {
  userId: string;
  audience: 'student' | 'staff';
  templates: LetterTemplate[];
  back: string;
}) {
  const router = useRouter();
  const mine = templates.filter((t) => t.audience === audience);
  const [key, setKey] = useState(mine[0]?.key ?? '');
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const template = mine.find((t) => t.key === key);
  const set = (name: string, value: string) => setInputs((v) => ({ ...v, [name]: value }));

  async function preview() {
    setBusy(true);
    setErr(null);
    // Blank answers are left out: the server fills them with nothing.
    const asked = Object.fromEntries(Object.entries(inputs).filter(([, v]) => v.trim()));
    const { ok, data } = await send('POST', '/letters/preview', {
      templateKey: key,
      userId,
      inputs: asked,
    });
    setBusy(false);
    if (ok) setDraft({ title: String(data.title), body: String(data.body) });
    else setErr(messageFor(data.code as string | undefined));
  }

  async function issue() {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', '/letters', {
      templateKey: key,
      userId,
      title: draft.title,
      body: draft.body,
    });
    setBusy(false);
    if (!ok) return setErr(messageFor(data.code as string | undefined));
    download(String(data.id));
    router.push(back);
    router.refresh();
  }

  return (
    <div className="stack-sm quiz-form">
      {mine.length === 0 ? (
        <p className="muted">There are no letter templates for this person yet.</p>
      ) : (
        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft) void issue();
            else void preview();
          }}
        >
          <label>
            Letter
            <select
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setInputs({});
                setDraft(null);
              }}
            >
              {mine.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          {!draft &&
            template?.asks.map((a) =>
              a === 'note' ? (
                <label key={a}>
                  {ASK_LABEL[a]}
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={inputs[a] ?? ''}
                    onChange={(e) => set(a, e.target.value)}
                  />
                </label>
              ) : a === 'conduct' ? (
                <label key={a}>
                  {ASK_LABEL[a]}
                  <input
                    list="letter-conduct"
                    maxLength={100}
                    value={inputs[a] ?? ''}
                    onChange={(e) => set(a, e.target.value)}
                  />
                  <datalist id="letter-conduct">
                    <option value="Excellent" />
                    <option value="Good" />
                    <option value="Satisfactory" />
                  </datalist>
                </label>
              ) : (
                // biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control
                <label key={a}>
                  {ASK_LABEL[a] ?? a}
                  {DATE_ASKS.includes(a) ? (
                    <DateInput value={inputs[a] ?? ''} onChange={(v) => set(a, v)} />
                  ) : (
                    <input
                      maxLength={300}
                      value={inputs[a] ?? ''}
                      onChange={(e) => set(a, e.target.value)}
                    />
                  )}
                </label>
              ),
            )}
          {draft && (
            <>
              <label>
                Title
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                Letter text
                <textarea
                  rows={12}
                  required
                  maxLength={6000}
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
              </label>
              <p className="muted">
                Check the text and change anything you need. Once issued, the letter gets its number
                and cannot be edited, only revoked.
              </p>
            </>
          )}
          <div className="row">
            <button type="submit" className="btn small" disabled={busy || !key}>
              {draft ? 'Issue letter' : 'Preview'}
            </button>
            {draft && (
              <button
                type="button"
                className="btn small secondary"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Back
              </button>
            )}
          </div>
          {err && (
            <p role="alert" className="alert">
              {err}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

/** A student's or staff member's letters; "Issue a letter" opens `issueHref`. */
export function LettersPanel({ letters, issueHref }: { letters: LetterRow[]; issueHref: string }) {
  return (
    <div className="stack-sm">
      <p>
        <Link className="btn small" href={issueHref}>
          Issue a letter
        </Link>
      </p>
      {letters.length === 0 ? (
        <p className="muted">No letters issued yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Letter</th>
                <th>Issued</th>
                <th>By</th>
                <th className="actions" />
              </tr>
            </thead>
            <tbody>
              {letters.map((l) => (
                <tr key={l.id}>
                  <td>{l.serial}</td>
                  <td>
                    {l.title} {l.revokedAt && <Pill tone="warn">Revoked</Pill>}
                  </td>
                  <td>{fmtDay(l.issuedAt)}</td>
                  <td>{l.issuedBy ?? '—'}</td>
                  <td className="actions">
                    <a className="btn small secondary" href={`/api/letters/${l.id}/pdf`} download>
                      Download
                    </a>{' '}
                    {!l.revokedAt && (
                      <ActionButton
                        label="Revoke"
                        tone="danger"
                        endpoint={`/letters/${l.id}/revoke`}
                        confirm="Revoke this letter? It stays in the records, marked revoked."
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
