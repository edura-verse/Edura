'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '../../icons';
import { Person, ResetPasswordButton, StatusBadge } from '../people-ui';

export interface StaffRow {
  membershipId: string;
  userId: string;
  designation?: string | null;
  name: string;
  email: string | null;
  status: string;
  role: string;
}

export function StaffTable({ rows, canManage }: { rows: StaffRow[]; canManage: boolean }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => `${r.name} ${r.email ?? ''}`.toLowerCase().includes(needle));
  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Search by name or email"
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
                      sub={[r.email, r.designation].filter(Boolean).join(' · ')}
                    />
                  </Link>
                </td>
                <td>
                  <span className="status">{r.role === 'owner' ? 'Administrator' : 'Teacher'}</span>
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
                {canManage && (
                  <td className="actions">
                    {r.role !== 'owner' && (
                      <ResetPasswordButton membershipId={r.membershipId} name={r.name} />
                    )}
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
