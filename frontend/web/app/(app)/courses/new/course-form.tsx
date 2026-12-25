'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { CampusChoice } from '../../kit';

type ClassOpt = { id: string; name: string; sectionName: string; campusId: string };

export function CourseForm({ classes, classId }: { classes: ClassOpt[]; classId?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The campus picked at the top (organization level): only its classes are offered.
  const [campus, setCampus] = useState('');
  // Opened from a class's page: that class comes ticked.
  const [picked, setPicked] = useState<Set<string>>(
    new Set(classId && classes.some((c) => c.id === classId) ? [classId] : []),
  );
  const shown = classes.filter((c) => !campus || c.campusId === campus);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const classIds = shown.filter((c) => picked.has(c.id)).map((c) => c.id);
    if (!classIds.length) return setError('Tick at least one class.');
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const { ok, data } = await send('POST', '/courses', {
      name: String(f.get('name') ?? ''),
      classIds,
      ...(String(f.get('code') ?? '').trim() ? { code: String(f.get('code')) } : {}),
      ...(f.get('campusId') ? { campusId: String(f.get('campusId')) } : {}),
    });
    setBusy(false);
    if (!ok) return setError(messageFor(data.code));
    const made = (data.ids as string[] | undefined) ?? [];
    if (!made.length)
      return setError('Every class you ticked already has a course with this name.');
    // One class: straight to the course (to add students). Several: the list shows them all.
    router.replace(made.length === 1 ? `/courses/${made[0]}` : '/courses');
  }

  return (
    <form
      onSubmit={onSubmit}
      className="form card card-body"
      onChange={(e) => {
        const t = e.target as unknown as HTMLSelectElement;
        if (t.name === 'campusId') {
          setCampus(t.value);
          setPicked(new Set());
        }
      }}
    >
      <CampusChoice kind="one" />
      <label>
        Course name
        <input
          name="name"
          placeholder="e.g. Mathematics, Class 8"
          minLength={2}
          maxLength={100}
          required
        />
      </label>
      <fieldset className="choice class-picks">
        <legend>
          Classes <span className="hint">(the course is made for each one you tick)</span>
        </legend>
        {shown.length > 0 && (
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setPicked(new Set(shown.map((c) => c.id)))}
            >
              Select all
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setPicked(new Set())}
            >
              Clear
            </button>
            <span className="hint">{picked.size} selected</span>
          </div>
        )}
        <div className="class-grid">
          {shown.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              <span>
                {c.name} · {c.sectionName}
              </span>
            </label>
          ))}
        </div>
        {shown.length === 0 && (
          <span className="hint">
            {classes.length ? 'This campus has no classes yet. ' : 'No classes yet. '}
            Create classes first on the <Link href="/academics/classes">Classes</Link> page.
          </span>
        )}
      </fieldset>
      <label>
        Code <span className="hint">(optional)</span>
        <input name="code" placeholder="e.g. ENG" maxLength={20} />
        <span className="hint">With several classes each gets its own code: ENG-G1, ENG-G2…</span>
      </label>
      <p className="hint">The teacher is set when the course is placed in the timetable.</p>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || classes.length === 0}>
          {busy
            ? 'Creating…'
            : picked.size > 1
              ? `Create for ${picked.size} classes`
              : 'Create course'}
        </button>
        <Link className="btn secondary" href="/courses">
          Cancel
        </Link>
      </div>
    </form>
  );
}
