'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ContinuousTabs } from '@/components/watermelon/continuous-tabs';
import { messageFor, send } from '../../../lib/client';
import { hintProps } from '../../../lib/hints';
import { phoneKeys, search } from '../../../lib/search';
import { Icon } from '../../icons';
import { Person, ResetPasswordButton, StatusBadge } from '../people-ui';
import { Mail, Tel } from '../ui';
import { PendingStudent } from './pending-actions';

export interface StudentRow {
  membershipId: string;
  userId: string;
  className?: string | null;
  rollNo?: string | null;
  admissionNo?: string | null;
  campusId?: string | null;
  quote?: { id: string; label: string } | null;
  phone?: string | null;
  name: string;
  username: string | null;
  status: string;
  guardians: { name: string; email: string | null; phone: string | null }[];
}

/** The most students one quote can hold (the quote API's limit). */
const QUOTE_MAX = 200;
/** Pending payment and on no quote yet: can be put on a new quote from here. */
const waiting = (r: StudentRow) => r.status === 'pending_payment' && !r.quote;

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
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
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
  const pending = rows.filter((r) => r.status === 'pending_payment').length;
  const selectable = canManage ? shown.filter(waiting) : [];
  const allPicked = selectable.length > 0 && selectable.every((r) => picked.has(r.userId));
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /** One quote per campus: the ticked students must all be in the same one. */
  async function createQuote() {
    const chosen = rows.filter((r) => picked.has(r.userId) && waiting(r));
    const campusIds = [...new Set(chosen.map((r) => r.campusId))];
    if (campusIds.length > 1)
      return setErr('A quote is for one campus: tick students from one campus at a time.');
    if (chosen.length > QUOTE_MAX)
      return setErr(
        `A quote holds up to ${QUOTE_MAX} students: untick ${chosen.length - QUOTE_MAX}.`,
      );
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', '/quotes', {
      existing: chosen.map((r) => r.userId),
      campusId: campusIds[0] ?? undefined,
    });
    setBusy(false);
    if (!ok) return setErr(messageFor(data.code));
    // The free trial still had places: they are enrolled, and there is no quote to open.
    if (data.free) {
      setPicked(new Set());
      return router.refresh();
    }
    router.push(`/quotes/${String(data.id)}`);
  }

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
        <ContinuousTabs
          ariaLabel="Filter by status"
          tabs={[
            { id: 'all', label: 'All' },
            { id: 'active', label: 'Active' },
            { id: 'pending_payment', label: `Pending payment (${pending})` },
          ]}
          defaultActiveId={status}
          onChange={setStatus}
        />
      </div>
      {picked.size > 0 && (
        <div className="toolbar selection-bar">
          <span>
            <b>{picked.size}</b> pending student{picked.size === 1 ? '' : 's'} selected
          </span>
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              disabled={busy}
              {...hintProps('common.clear')}
              onClick={() => {
                setPicked(new Set());
                setErr(null);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={createQuote}
              {...hintProps('students.quote.create')}
            >
              {busy ? 'Creating…' : 'Create quote'}
            </button>
          </div>
          {err && (
            <p role="alert" className="alert">
              {err}
            </p>
          )}
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {selectable.length > 0 && (
                <th className="pick">
                  <input
                    type="checkbox"
                    aria-label="Select every pending student shown that is on no quote"
                    checked={allPicked}
                    onChange={() =>
                      setPicked((p) => {
                        const n = new Set(p);
                        for (const r of selectable)
                          allPicked ? n.delete(r.userId) : n.add(r.userId);
                        return n;
                      })
                    }
                  />
                </th>
              )}
              <th>Student</th>
              <th>Guardian</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.membershipId}>
                {selectable.length > 0 && (
                  <td className="pick">
                    {waiting(r) && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.name}`}
                        checked={picked.has(r.userId)}
                        onChange={() => togglePick(r.userId)}
                      />
                    )}
                  </td>
                )}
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
                        {g.phone && <Tel n={g.phone} />}
                        {g.email && (
                          <>
                            {g.phone && ' · '}
                            <Mail to={g.email} />
                          </>
                        )}
                      </small>
                    </div>
                  ))}
                </td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
                {canManage && (
                  <td className="actions">
                    {r.status !== 'pending_payment' && (
                      <ResetPasswordButton
                        membershipId={r.membershipId}
                        name={r.name}
                        username={r.username}
                      />
                    )}
                    {r.status === 'pending_payment' && (
                      <PendingStudent
                        userId={r.userId}
                        name={r.name}
                        quote={r.quote ?? null}
                        compact
                      />
                    )}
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
