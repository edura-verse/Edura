'use client';

import Link from 'next/link';
import { useState } from 'react';
import { groupBy } from '../../../lib/format';
import { search } from '../../../lib/search';
import { Icon } from '../../icons';

export interface CourseTile {
  id: string;
  name: string;
  className: string | null;
  sectionName: string | null;
  teacherName: string | null;
  students: number;
  /** Set only when the viewer works across 2+ campuses. */
  campus: string | null;
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const uniq = (xs: (string | null)[]) =>
  [...new Set(xs.filter((x): x is string => !!x))].sort(byText);
const classOf = (c: CourseTile) =>
  c.className ? [c.className, c.sectionName].filter(Boolean).join(' · ') : 'No class';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The classes taking one course: each row opens that class's register for the course. */
function ClassLinks({ rows }: { rows: CourseTile[] }) {
  return (
    <ul className="class-links">
      {rows.map((c) => (
        <li key={c.id}>
          <Link href={`/attendance/${c.id}`}>
            <span>
              <strong>
                {c.name} · {classOf(c)}
                {c.campus && ` (${c.campus})`}
              </strong>
              <small>
                {c.teacherName ?? 'No teacher yet'} · {plural(c.students, 'student')}
              </small>
            </span>
            <span className="badge go">Take attendance</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The staff Subject Attendance list: each course once ("Art and Drawing"), its classes underneath,
 * as cards or as list rows, with search and class/course filters over every course and class.
 */
export function CourseTiles({ courses, view }: { courses: CourseTile[]; view: 'cards' | 'list' }) {
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [course, setCourse] = useState('');
  const sorted = [...courses].sort(
    (a, b) => byText(a.name, b.name) || byText(classOf(a), classOf(b)),
  );
  const shown = search(
    q,
    sorted.filter((c) => (!cls || c.className === cls) && (!course || c.name === course)),
    (c) => [c.name, c.className, c.teacherName, c.campus],
  );
  // One entry per course name, however many classes take it.
  const groups = groupBy(shown, (c) => c.name.trim().replace(/\s+/g, ' ').toLowerCase());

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
      {groups.length === 0 ? (
        <p className="empty-state card">No course matches this search.</p>
      ) : view === 'list' ? (
        <div className="course-groups">
          {groups.map(([key, rows]) => (
            <details key={key} className="course-group card">
              <summary>
                <span className="cg-name">
                  <Icon name="chevron" size={16} />
                  <strong>{rows[0]?.name}</strong>
                </span>
                <span className="muted">
                  {plural(rows.length, 'class', 'classes')} ·{' '}
                  {plural(
                    rows.reduce((n, c) => n + c.students, 0),
                    'student',
                  )}
                </span>
              </summary>
              <ClassLinks rows={rows} />
            </details>
          ))}
        </div>
      ) : (
        <ul className="course-cards">
          {groups.map(([key, rows]) => (
            <li key={key}>
              <details className="course-card card">
                <summary>
                  <span className="stat-icon green">
                    <Icon name="attendance" />
                  </span>
                  <div>
                    <h3>{rows[0]?.name}</h3>
                    <ul className="cc-classes">
                      {rows.map((c) => (
                        <li key={c.id}>{classOf(c)}</li>
                      ))}
                    </ul>
                  </div>
                  <Icon name="chevron" size={16} />
                </summary>
                <ClassLinks rows={rows} />
              </details>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
