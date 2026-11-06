'use client';

import Link from 'next/link';
import { useState } from 'react';
import { fmtDate, pkr } from '../../../lib/format';
import { Icon } from '../../icons';
import { Person } from '../people-ui';
import { FEE_STATUS as STATUS } from './shared';

interface Row {
  id: string;
  title: string;
  amountMinor: number;
  balanceMinor: number;
  dueOn: string;
  studentName: string;
  status: string;
}

export function FeesTable({ rows }: { rows: Row[] }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (status === 'all' || r.status === status) &&
      `${r.studentName} ${r.title}`.toLowerCase().includes(needle),
  );
  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Search by student or voucher"
            aria-label="Search vouchers"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <fieldset className="seg">
          <legend className="sr-only">Filter by status</legend>
          {[
            ['all', 'All'],
            ['unpaid', 'Unpaid'],
            ['partial', 'Part paid'],
            ['overdue', 'Overdue'],
            ['paid', 'Paid'],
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
              <th>Voucher</th>
              <th>Due</th>
              <th>Amount</th>
              <th>Still due</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v) => (
              <tr key={v.id}>
                <td>
                  <Person name={v.studentName} />
                </td>
                <td>
                  <Link href={`/fees/${v.id}`}>{v.title}</Link>
                </td>
                <td>{fmtDate(v.dueOn)}</td>
                <td>{pkr(v.amountMinor)}</td>
                <td>{pkr(v.balanceMinor)}</td>
                <td>
                  <span className={`status ${STATUS[v.status]?.[1]}`}>{STATUS[v.status]?.[0]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="empty-state">
            {rows.length === 0 ? 'No vouchers yet.' : 'No vouchers match.'}
          </p>
        )}
      </div>
    </section>
  );
}
