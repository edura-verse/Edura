'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export interface Preview {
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
 * "Promote all classes", step 2: what the year-end rollover would do, run on "Yes". The same
 * rollover runs by itself after the year's last day once the next year exists.
 */
export function RolloverConfirm({ from, preview }: { from: string; preview: Preview }) {
  const router = useRouter();
  const [done, setDone] = useState<Done | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setErr('');
    const res = await send('POST', '/promotions/rollover', { fromSessionId: from });
    setBusy(false);
    if (!res.ok) return setErr(messageFor(res.data.code));
    setDone(res.data as unknown as Done);
    router.refresh();
  }

  return (
    <section className="card card-body stack-sm">
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      {done ? (
        <>
          <p role="status" className="notice-ok">
            Done: {n(done.promoted, 'student')} promoted, {done.repeated} held back,{' '}
            {done.graduated} moved to Alumni.
            {done.madeCurrent && ` ${done.nextYear} is now the current year.`}
          </p>
          {done.unresolved.length > 0 && (
            <UnresolvedList rows={done.unresolved} lead="Still waiting for your decision:" />
          )}
        </>
      ) : (
        <>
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
        </>
      )}
    </section>
  );
}

function UnresolvedList({ rows, lead }: { rows: Preview['unresolved']; lead: string }) {
  return (
    <div className="notice">
      <p>
        {lead} {n(rows.length, 'student')}. Decide for them class by class on the{' '}
        <Link href="/academics/promotions">Promotions</Link> page.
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
