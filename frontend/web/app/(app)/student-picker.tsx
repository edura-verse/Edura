'use client';

import { useRef, useState } from 'react';
import { Icon } from '../icons';
import { useDismiss } from '../site-menu';

export interface PickStudent {
  userId: string;
  name: string;
  username: string | null;
  className?: string | null;
  sectionName?: string | null;
  gender?: string | null;
  /** Already done (e.g. in the course): shown ticked and locked, never picked again. */
  locked?: boolean;
}
export interface FilterGroup {
  key: string;
  label: string;
  of: (s: PickStudent) => string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Class, section and gender: each student has one value per group (or the group's "none" value). */
const BASE: FilterGroup[] = [
  { key: 'class', label: 'Class', of: (s) => s.className ?? 'No class' },
  { key: 'section', label: 'Section', of: (s) => s.sectionName ?? 'No section' },
  { key: 'gender', label: 'Gender', of: (s) => (s.gender ? cap(s.gender) : 'Not set') },
];
const sortValues = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * Picking students from a long list: search by name or username, a Filters pop-up (several
 * values per group: any within a group, all across groups), "Select N shown" and a counter.
 * Used by the course page (Add students) and fee vouchers (Choose students).
 */
export function StudentPicker({
  students,
  picked,
  onPick,
  groups: extra = [],
  lockedLabel,
}: {
  students: PickStudent[];
  picked: Set<string>;
  onPick: (next: Set<string>) => void;
  /** Extra filter groups shown first (e.g. In this course / Not in course). */
  groups?: FilterGroup[];
  /** Label after a locked student's name and in the counter, e.g. "In course". */
  lockedLabel?: string;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useDismiss(menu);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Record<string, Set<string>>>({});

  const all = [...extra, ...BASE];
  // Gender is optional on the student record: offered only once someone has it.
  const groups = all
    .filter((g) => g.key !== 'gender' || students.some((s) => s.gender))
    .map((g) => ({ ...g, values: [...new Set(students.map(g.of))].sort(sortValues) }));
  const active = Object.values(filters).reduce((n, s) => n + s.size, 0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = students.filter(
    (s) =>
      all.every((g) => !filters[g.key]?.size || filters[g.key]?.has(g.of(s))) &&
      words.every((w) => `${s.name} ${s.username ?? ''}`.toLowerCase().includes(w)),
  );
  const pickable = shown.filter((s) => !s.locked);
  const locked = students.filter((s) => s.locked).length;

  const toggle = (id: string) => {
    const n = new Set(picked);
    n.has(id) ? n.delete(id) : n.add(id);
    onPick(n);
  };
  const toggleFilter = (key: string, value: string) =>
    setFilters((f) => {
      const n = new Set(f[key]);
      n.has(value) ? n.delete(value) : n.add(value);
      return { ...f, [key]: n };
    });

  return (
    <div className="stack-sm">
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
                        {v} <small>{students.filter((s) => g.of(s) === v).length}</small>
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
          disabled={pickable.length === 0}
          onClick={() => onPick(new Set([...picked, ...pickable.map((s) => s.userId)]))}
        >
          {shown.length === students.length ? 'Select all' : `Select ${pickable.length} shown`}
        </button>
        <button type="button" className="btn secondary small" onClick={() => onPick(new Set())}>
          Clear
        </button>
        <span className="muted">
          {lockedLabel && `${locked} ${lockedLabel.toLowerCase()} · `}
          {picked.size} selected · showing {shown.length} of {students.length}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="empty-state">No students match this search and these filters.</p>
      ) : (
        <ul className="checklist">
          {shown.map((s) => (
            <li key={s.userId}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={Boolean(s.locked) || picked.has(s.userId)}
                  disabled={s.locked}
                  onChange={() => toggle(s.userId)}
                />
                <span>
                  {s.name} {s.username && <small>@{s.username}</small>}
                  {s.className && (
                    <small>
                      {' '}
                      · {s.className}
                      {s.sectionName && ` ${s.sectionName}`}
                    </small>
                  )}
                  {s.locked && lockedLabel && <small className="in-course"> · {lockedLabel}</small>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
