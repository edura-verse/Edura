'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

type Opt = { id: string; name: string };

/**
 * The Class cell of a course row: a dropdown of checkboxes, so one course can be given to several
 * classes at once. A course with no class yet takes the first class ticked for this row and a copy
 * of the course (same name and code) goes to each of the others; a course that has a class keeps
 * it and gets a copy per newly ticked class. Classes already taught this course are shown ticked
 * and cannot be ticked again. Moving a row to another class is Edit.
 */
export function ClassPicker({
  courseId,
  current,
  options,
  taken,
  label,
}: {
  courseId: string;
  /** This row's own class, if it has one. */
  current: { id: string; name: string } | null;
  options: Opt[];
  /** Ids of the classes that already have this course (this row's included). */
  taken: string[];
  label: string;
}) {
  const router = useRouter();
  const box = useRef<HTMLDetailsElement>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const have = new Set(taken);
  const free = options.filter((o) => !have.has(o.id));

  async function apply() {
    if (!picked.length) return;
    setBusy(true);
    setError(null);
    let rest = picked;
    if (!current) {
      const r = await send('PATCH', `/courses/${courseId}`, { classId: picked[0] });
      if (!r.ok) {
        setBusy(false);
        return setError(messageFor(r.data.code));
      }
      rest = picked.slice(1);
    }
    if (rest.length) {
      const r = await send('POST', `/courses/${courseId}/classes`, { classIds: rest });
      if (!r.ok) {
        setBusy(false);
        router.refresh();
        return setError(messageFor(r.data.code));
      }
    }
    setBusy(false);
    setPicked([]);
    box.current?.removeAttribute('open');
    router.refresh();
  }

  return (
    <details className="class-pick" ref={box}>
      <summary aria-label={label}>
        {(current && (options.find((o) => o.id === current.id)?.name ?? current.name)) ||
          'Choose classes…'}
      </summary>
      <div className="class-pick-panel">
        <div className="row">
          <button
            type="button"
            className="btn secondary small"
            onClick={() => setPicked(free.map((o) => o.id))}
          >
            Select all
          </button>
          <button type="button" className="btn secondary small" onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
        <div className="class-pick-list">
          {options.map((o) => (
            <label key={o.id} className="check">
              <input
                type="checkbox"
                checked={have.has(o.id) || picked.includes(o.id)}
                disabled={have.has(o.id)}
                onChange={(e) =>
                  setPicked((p) => (e.target.checked ? [...p, o.id] : p.filter((x) => x !== o.id)))
                }
              />
              <span>{o.name}</span>
            </label>
          ))}
        </div>
        {error && (
          <small role="alert" className="field-error">
            {error}
          </small>
        )}
        <button
          type="button"
          className="btn small"
          disabled={busy || !picked.length}
          onClick={apply}
        >
          {busy
            ? 'Saving…'
            : picked.length
              ? `Add to ${picked.length} class${picked.length === 1 ? '' : 'es'}`
              : 'Tick classes to add'}
        </button>
      </div>
    </details>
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
