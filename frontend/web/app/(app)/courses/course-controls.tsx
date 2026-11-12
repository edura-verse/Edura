'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

type Opt = { id: string; name: string };

/** A dropdown in a course row that saves straight away (teacher or class). */
export function CourseSelect({
  courseId,
  field,
  value,
  options,
  none,
  label,
}: {
  courseId: string;
  field: 'teacherUserId' | 'classId';
  value: string | null;
  options: Opt[];
  /** Label of the empty choice; without it a value is required. */
  none?: string;
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="cell-select">
      <select
        aria-label={label}
        value={value ?? ''}
        disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          setError(null);
          const r = await send('PATCH', `/courses/${courseId}`, {
            [field]: e.target.value || null,
          });
          setBusy(false);
          if (r.ok) router.refresh();
          else setError(messageFor(r.data.code));
        }}
      >
        {none !== undefined ? (
          <option value="">{none}</option>
        ) : (
          !value && (
            <option value="" disabled>
              Choose…
            </option>
          )
        )}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {error && (
        <small role="alert" className="field-error">
          {error}
        </small>
      )}
    </span>
  );
}

/** "Use these courses in other campuses": pick a source campus and the campuses to copy into. */
export function CopyCourses({ campuses }: { campuses: Opt[] }) {
  const router = useRouter();
  const [from, setFrom] = useState(campuses[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = (id: string) => campuses.find((c) => c.id === id)?.name ?? 'campus';

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const to = new FormData(e.currentTarget).getAll('to').map(String);
    if (!to.length) return setError('Tick at least one campus to copy into.');
    setBusy(true);
    setError(null);
    setResult(null);
    const r = await send('POST', '/courses/copy-to-campuses', {
      fromCampusId: from,
      toCampusIds: to,
    });
    setBusy(false);
    if (!r.ok) return setError(messageFor(r.data.code));
    const rows = r.data as unknown as {
      campusId: string;
      copied: number;
      existing: number;
      skipped: string[];
    }[];
    setResult(
      rows.map(
        (d) =>
          `${name(d.campusId)}: ${d.copied} copied` +
          (d.existing ? `, ${d.existing} already there` : '') +
          (d.skipped.length ? `. No matching class for ${d.skipped.join(', ')}` : '') +
          '.',
      ),
    );
    router.refresh();
  }

  return (
    <form className="form card card-body" onSubmit={onSubmit}>
      <p className="hint">
        Copies every course with its class into the campuses you tick. Each course goes to the class
        with the same section and name there. Teachers come from each campus's timetable.
      </p>
      <label>
        Copy from
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          {campuses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="choice">
        <legend>Into</legend>
        {campuses
          .filter((c) => c.id !== from)
          .map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" name="to" value={c.id} defaultChecked /> <span>{c.name}</span>
            </label>
          ))}
      </fieldset>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="notice-ok">
          {result.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Copying…' : 'Copy courses'}
        </button>
      </div>
    </form>
  );
}
