'use client';

import Link from 'next/link';
import { useState } from 'react';
import { phoneKeys, search } from '../../../lib/search';
import { Icon } from '../../icons';
import { ActionButton } from '../kit';
import { Person, ResetPasswordButton, StatusBadge } from '../people-ui';

export interface StaffRow {
  isTeacher: boolean;
  membershipId: string;
  userId: string;
  designation?: string | null;
  employeeId?: string | null;
  department?: string | null;
  phone?: string | null;
  name: string;
  email: string | null;
  /** Staff added without an email sign in with this. */
  username: string | null;
  status: string;
  role: string;
  specialization?: string | null;
  subjects?: { id: string; name: string }[];
  /** Where their staff roles apply; null = every campus. */
  campusIds?: (string | null)[] | null;
}

/** Same split as the Teachers and Administrators cards on the page: a teacher, or else an administrator. */
function roleLabel(r: StaffRow): 'Teacher' | 'Administrator' {
  return r.isTeacher ? 'Teacher' : 'Administrator';
}

export function StaffTable({
  rows,
  canManage,
  campuses = [],
  switchFor,
}: {
  rows: StaffRow[];
  canManage: boolean;
  /** The viewer's own user id when they may deactivate people, else undefined. */
  switchFor?: string;
  /** Shown as a label when the viewer works across 2+ campuses. */
  campuses?: { id: string; name: string }[];
}) {
  const [q, setQ] = useState('');
  const campusOf = (r: StaffRow) =>
    campuses.length < 2 || !r.campusIds
      ? null
      : r.campusIds.includes(null)
        ? 'All campuses'
        : r.campusIds.map((id) => campuses.find((c) => c.id === id)?.name ?? '').join(', ');
  const shown = search(q, rows, (r) => [
    r.name,
    r.email,
    r.username,
    r.employeeId,
    r.designation,
    r.department,
    roleLabel(r).toLowerCase(),
    r.specialization,
    campusOf(r),
    ...(r.subjects ?? []).map((j) => j.name),
    ...phoneKeys(r.phone),
  ]);
  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Name, employee ID, email, subject, designation, campus or phone"
            aria-label="Search staff"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <span className="muted">
          {shown.length} of {rows.length}
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.membershipId}>
                <td>
                  <Link
                    href={`/staff/${r.userId}`}
                    style={{ textDecoration: 'none', color: 'inherit' }}
                  >
                    <Person
                      name={r.name}
                      sub={[r.email, r.username, r.employeeId, r.designation, campusOf(r)]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  </Link>
                </td>
                <td>
                  <span className="status">{roleLabel(r)}</span>
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
                {canManage && (
                  <td className="actions">
                    <span className="row">
                      <Link className="btn small secondary" href={`/staff/${r.userId}`}>
                        Edit
                      </Link>
                      {r.role !== 'owner' && (
                        <ResetPasswordButton
                          membershipId={r.membershipId}
                          name={r.name}
                          username={r.username ?? r.email}
                        />
                      )}
                      {switchFor &&
                        r.role !== 'owner' &&
                        r.userId !== switchFor &&
                        (r.status === 'active' ? (
                          <ActionButton
                            label="Deactivate"
                            tone="danger"
                            method="PATCH"
                            endpoint={`/members/${r.userId}/status`}
                            body={{ status: 'suspended' }}
                            confirm={`Deactivate ${r.name}? They are signed out and cannot sign in until reactivated. Their records are kept.`}
                          />
                        ) : (
                          r.status === 'suspended' && (
                            <ActionButton
                              label="Reactivate"
                              method="PATCH"
                              endpoint={`/members/${r.userId}/status`}
                              body={{ status: 'active' }}
                            />
                          )
                        ))}
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="empty-state">No one matches “{q}”.</p>}
      </div>
    </section>
  );
}
