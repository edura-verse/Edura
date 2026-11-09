'use client';

import Link from 'next/link';
import { useState } from 'react';
import { phoneKeys, search } from '../../../lib/search';
import { Icon } from '../../icons';
import { Person, ResetPasswordButton, StatusBadge } from '../people-ui';

export interface StudentRow {
  membershipId: string;
  userId: string;
  className?: string | null;
  rollNo?: string | null;
  admissionNo?: string | null;
  campusId?: string | null;
  phone?: string | null;
  name: string;
  username: string | null;
  status: string;
  guardians: { name: string; email: string | null; phone: string }[];
}

export function StudentsTable({
  rows,
  canManage,
  campuses = [],
}: {
  rows: StudentRow[];
  canManage: boolean;
  /** Shown as a label when the viewer works across 2+ campuses. */
  campuses?: { id: string; name: string }[];
}) {
  const campusOf = (id?: string | null) =>
    campuses.length > 1 ? (campuses.find((c) => c.id === id)?.name ?? null) : null;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const shown = search(
    q,
    rows.filter((r) => status === 'all' || r.status === status),
    (r) => [
      r.name,
      r.username,
      r.className,
      r.rollNo,
      r.admissionNo,
      campusOf(r.campusId),
      ...phoneKeys(r.phone),
      ...r.guardians.flatMap((g) => [g.name, g.email, ...phoneKeys(g.phone)]),
    ],
  );
  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Name, roll no., admission no., class, username, phone or guardian"
            aria-label="Search students"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <fieldset className="seg">
          <legend className="sr-only">Filter by status</legend>
          {[
            ['all', 'All'],
            ['active', 'Active'],
            ['pending_payment', 'Pending payment'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() => setStatus(value as string)}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Guardian</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.membershipId}>
                <td>
                  <Link
                    href={`/students/${r.userId}`}
                    style={{ textDecoration: 'none', color: 'inherit' }}
                  >
                    <Person
                      name={r.name}
                      sub={
                        [
                          r.username ? `@${r.username}` : null,
                          r.className
                            ? `${r.className}${r.rollNo ? ` · roll ${r.rollNo}` : ''}`
                            : null,
                          r.admissionNo ? `adm. ${r.admissionNo}` : null,
                          campusOf(r.campusId),
                        ]
                          .filter(Boolean)
                          .join(' · ') || null
                      }
                    />
                  </Link>
                </td>
                <td>
                  {r.guardians.map((g) => (
                    <div key={`${g.email}${g.phone}`} className="cell-stack">
                      <span>{g.name}</span>
                      <small>
                        {g.phone}
                        {g.email ? ` · ${g.email}` : ''}
                      </small>
                    </div>
                  ))}
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
                {canManage && (
                  <td className="actions">
                    <ResetPasswordButton membershipId={r.membershipId} name={r.name} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="empty-state">
            {rows.length === 0 ? 'No students yet.' : 'No students match your search.'}
          </p>
        )}
      </div>
    </section>
  );
}
