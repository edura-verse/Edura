'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { Icon } from '../../../icons';
import { useDismiss } from '../../../site-menu';

interface Candidate {
  userId: string;
  name: string;
  username: string | null;
  classId: string | null;
  className: string | null;
  sectionName: string | null;
  gender: string | null;
  /** Already in this course: shown ticked and locked. */
  inCourse: boolean;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The filter groups: each student has one value per group (or the group's "none" value). */
const GROUPS = [
  {
    key: 'course',
    label: 'Course',
    of: (c: Candidate) => (c.inCourse ? 'In this course' : 'Not in course'),
  },
  { key: 'class', label: 'Class', of: (c: Candidate) => c.className ?? 'No class' },
  { key: 'section', label: 'Section', of: (c: Candidate) => c.sectionName ?? 'No section' },
  { key: 'gender', label: 'Gender', of: (c: Candidate) => (c.gender ? cap(c.gender) : 'Not set') },
] as const;
type Filters = Record<string, Set<string>>;
const sortValues = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function AddStudents({
  courseId,
  candidates,
}: {
  courseId: string;
  candidates: Candidate[];
}) {
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  useDismiss(menu);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Gender is optional on the student record: offered only once someone has it.
  const groups = GROUPS.filter((g) => g.key !== 'gender' || candidates.some((c) => c.gender)).map(
    (g) => ({ ...g, values: [...new Set(candidates.map(g.of))].sort(sortValues) }),
  );
  const active = Object.values(filters).reduce((n, s) => n + s.size, 0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  // Within a group any ticked value matches; across groups all must match.
  const shown = candidates.filter(
    (c) =>
      GROUPS.every((g) => !filters[g.key]?.size || filters[g.key]?.has(g.of(c))) &&
      words.every((w) => `${c.name} ${c.username ?? ''}`.toLowerCase().includes(w)),
  );
  const addable = shown.filter((c) => !c.inCourse);
  const inCourse = candidates.filter((c) => c.inCourse).length;

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const toggleFilter = (key: string, value: string) =>
    setFilters((f) => {
      const n = new Set(f[key]);
      n.has(value) ? n.delete(value) : n.add(value);
      return { ...f, [key]: n };
    });

  async function add() {
    setBusy(true);
    setError(null);
    const { ok, data } = await send('POST', `/courses/${courseId}/students`, {
      studentUserIds: [...picked],
    });
    setBusy(false);
    if (ok) {
      setPicked(new Set());
      router.refresh();
    } else setError(messageFor(data.code));
  }

  return (
    <section className="card">
      <header>
        <h2>Add students</h2>
      </header>
      {candidates.length === 0 ? (
        <p className="empty-state">
          No active students are waiting. Students appear here once their payment is approved.
        </p>
      ) : (
        <div className="card-body">
          <div className="row">
            <label className="search">
              <Icon name="search" size={18} />
              <input
                type="search"
                placeholder="Search by name or username"
                aria-label="Search students"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
            <details ref={menu} className="filter-menu">
              <summary className="btn secondary small">
                <Icon name="filter" size={16} /> Filters
                {active > 0 && <span className="filter-count">{active}</span>}
              </summary>
              <div className="filter-panel">
                {groups.map((g) => (
                  <fieldset key={g.key}>
                    <legend>{g.label}</legend>
                    <div className="filter-options">
                      {g.values.map((v) => (
                        <label key={v} className="check">
                          <input
                            type="checkbox"
                            checked={filters[g.key]?.has(v) ?? false}
                            onChange={() => toggleFilter(g.key, v)}
                          />
                          <span>
                            {v} <small>{candidates.filter((c) => g.of(c) === v).length}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <div className="row">
                  <button
                    type="button"
                    className="btn secondary small"
                    disabled={active === 0}
                    onClick={() => setFilters({})}
                  >
                    Clear filters
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => menu.current?.removeAttribute('open')}
                  >
                    Show {shown.length}
                  </button>
                </div>
              </div>
            </details>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              disabled={addable.length === 0}
              onClick={() => setPicked((p) => new Set([...p, ...addable.map((c) => c.userId)]))}
            >
              {shown.length === candidates.length ? 'Select all' : `Select ${addable.length} shown`}
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setPicked(new Set())}
            >
              Clear
            </button>
            <span className="muted">
              {inCourse} in course · {picked.size} selected · showing {shown.length} of{' '}
              {candidates.length}
            </span>
          </div>
          {shown.length === 0 ? (
            <p className="empty-state">No students match this search and these filters.</p>
          ) : (
            <ul className="checklist">
              {shown.map((c) => (
                <li key={c.userId}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={c.inCourse || picked.has(c.userId)}
                      disabled={c.inCourse}
                      onChange={() => toggle(c.userId)}
                    />
                    <span>
                      {c.name} {c.username && <small>@{c.username}</small>}
                      {c.className && (
                        <small>
                          {' '}
                          · {c.className}
                          {c.sectionName && ` ${c.sectionName}`}
                        </small>
                      )}
                      {c.inCourse && <small className="in-course"> · In course</small>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy || picked.size === 0}
              onClick={add}
            >
              {busy ? 'Adding…' : `Add ${picked.size || ''} selected`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
