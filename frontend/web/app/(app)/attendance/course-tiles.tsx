'use client';

import Link from 'next/link';
import { useState } from 'react';
import { search } from '../../../lib/search';
import { Icon } from '../../icons';

export interface CourseTile {
  id: string;
  name: string;
  className: string | null;
  teacherName: string | null;
  students: number;
  /** Set only when the viewer works across 2+ campuses. */
  campus: string | null;
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const uniq = (xs: (string | null)[]) =>
  [...new Set(xs.filter((x): x is string => !!x))].sort(byText);

/** The staff attendance list: one tile per course and class, with search and class/course filters. */
export function CourseTiles({ courses }: { courses: CourseTile[] }) {
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [course, setCourse] = useState('');
  const sorted = [...courses].sort(
    (a, b) => byText(a.name, b.name) || byText(a.className ?? '', b.className ?? ''),
  );
  const shown = search(
    q,
    sorted.filter((c) => (!cls || c.className === cls) && (!course || c.name === course)),
    (c) => [c.name, c.className, c.teacherName, c.campus],
  );

  return (
    <>
      <div className="card toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Search course, class or teacher"
            aria-label="Search courses"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div className="row">
          <select
            aria-label="Filter by class"
            style={{ width: 'auto' }}
            value={cls}
            onChange={(e) => setCls(e.target.value)}
          >
            <option value="">All classes</option>
            {uniq(courses.map((c) => c.className)).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <select
            aria-label="Filter by course"
            style={{ width: 'auto' }}
            value={course}
            onChange={(e) => setCourse(e.target.value)}
          >
            <option value="">All courses</option>
            {uniq(courses.map((c) => c.name)).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="empty-state card">No course matches this search.</p>
      ) : (
        <ul className="tiles">
          {shown.map((c) => (
            <li key={c.id} className="tile open">
              <Link className="tile-link" href={`/attendance/${c.id}`}>
                <span className="stat-icon green">
                  <Icon name="attendance" />
                </span>
                <div>
                  <h3>{c.name}</h3>
                  <p>
                    <strong>{c.className ?? 'No class'}</strong>
                    {c.campus && ` · ${c.campus}`}
                  </p>
                  <p>
                    {c.students} student{c.students === 1 ? '' : 's'}
                  </p>
                </div>
                <span className="badge go">Open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
