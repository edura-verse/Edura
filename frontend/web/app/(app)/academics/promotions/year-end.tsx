'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

interface Preview {
  year: string;
  nextYear: string | null;
  copiesStructure: boolean;
  promoted: number;
  repeated: number;
  graduated: number;
  flows: { label: string; count: number }[];
  unresolved: { userId: string; name: string; className: string; reason: string }[];
}
interface Done {
  nextYear: string;
  promoted: number;
  repeated: number;
  graduated: number;
  madeCurrent: boolean;
  unresolved: Preview['unresolved'];
}

const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;

/**
 * "Promote all classes": shows what the year-end rollover would do, then runs it on a second click.
 * The same rollover runs by itself after the year's last day once the next year exists.
 */
export function YearEnd({ years }: { years: { id: string; name: string; isCurrent: boolean }[] }) {
  const router = useRouter();
  const [from, setFrom] = useState(years.find((y) => y.isCurrent)?.id ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function look() {
    setBusy(true);
    setErr('');
    setDone(null);
    const res = await fetch(`/api/promotions/rollover/preview?fromSessionId=${from}`, {
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(messageFor(data.code));
    setPreview(data as Preview);
  }

  async function run() {
    setBusy(true);
    setErr('');
    const res = await send('POST', '/promotions/rollover', { fromSessionId: from });
    setBusy(false);
    if (!res.ok) return setErr(messageFor(res.data.code));
    setPreview(null);
    setDone(res.data as unknown as Done);
    router.refresh();
  }

  return (
    <section className="card card-body stack-sm">
      <h2>Promote all classes</h2>
      <p className="muted">
        Every class moves up one level (PG → Nursery → KG → Grade 1 … Grade 12) into the next
        academic year. Students marked <b>Hold back</b> repeat their class with the newly promoted
        students, and the highest class graduates to Alumni. This also happens by itself the first
        time Edura is used after the year&apos;s last day, once the next year exists.
      </p>
      <div className="inline-form form">
        <label>
          Year that is ending
          <select
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPreview(null);
            }}
          >
            <option value="">Choose…</option>
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name}
                {y.isCurrent ? ' (current)' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn secondary" disabled={!from || busy} onClick={look}>
          Preview
        </button>
      </div>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      {preview && (
        <div className="stack-sm">
          {preview.nextYear ? (
            <p>
              From <b>{preview.year}</b> into <b>{preview.nextYear}</b>:{' '}
              {n(preview.promoted, 'student')} promoted, {preview.repeated} held back,{' '}
              {preview.graduated} to Alumni.
              {preview.copiesStructure &&
                ` ${preview.nextYear} has no classes yet, so this year's classes are copied into it first.`}
            </p>
          ) : (
            <p className="notice">
              There is no academic year after {preview.year} yet. Create it under Academic Periods
              first.
            </p>
          )}
          {preview.flows.length > 0 && (
            <ul>
              {preview.flows.map((f) => (
                <li key={f.label}>
                  {f.label}: {f.count}
                </li>
              ))}
            </ul>
          )}
          {preview.unresolved.length > 0 && (
            <UnresolvedList rows={preview.unresolved} lead="These students will not be moved:" />
          )}
          {preview.nextYear && (
            <button type="button" className="btn" disabled={busy} onClick={run}>
              Yes, promote all classes into {preview.nextYear}
            </button>
          )}
        </div>
      )}
      {done && (
        <div className="stack-sm">
          <p role="status" className="notice-ok">
            Done: {n(done.promoted, 'student')} promoted, {done.repeated} held back,{' '}
            {done.graduated} moved to Alumni.
            {done.madeCurrent && ` ${done.nextYear} is now the current year.`}
          </p>
          {done.unresolved.length > 0 && (
            <UnresolvedList rows={done.unresolved} lead="Still waiting for your decision:" />
          )}
        </div>
      )}
    </section>
  );
}

function UnresolvedList({ rows, lead }: { rows: Preview['unresolved']; lead: string }) {
  return (
    <div className="notice">
      <p>
        {lead} {n(rows.length, 'student')}. Decide for them class by class below.
      </p>
      <ul>
        {rows.map((u) => (
          <li key={u.userId}>
            {u.name} ({u.className}): {u.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
