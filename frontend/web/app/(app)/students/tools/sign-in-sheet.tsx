'use client';

import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { PrintButton } from '../../people-ui';

/** The most students one sheet can hold (the API's limit). */
const MAX = 500;

interface Row {
  userId: string;
  name: string;
  className: string | null;
  username: string;
  tempPassword: string;
  parent: { name: string; login: string; tempPassword: string } | null;
}

/** Sign-in details of a class on one printable sheet, for students who never chose a password. */
export function SignInSheet({
  schoolCode,
  students,
}: {
  schoolCode: string;
  students: { userId: string; group: string }[];
}) {
  const groups = [...new Set(students.map((s) => s.group))].sort();
  const [group, setGroup] = useState(groups[0] ?? '');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inGroup = students.filter((s) => s.group === group);
  const title = group || 'Students with no class';

  async function make() {
    if (
      !window.confirm(
        `Make new temporary passwords for ${title}? Only students who have not chosen their own are included. An earlier printout of theirs stops working.`,
      )
    )
      return;
    setBusy(true);
    setErr(null);
    setRows(null);
    const r = await send('POST', '/people/students/sign-in-sheet', {
      userIds: inGroup.slice(0, MAX).map((s) => s.userId),
    });
    setBusy(false);
    if (r.ok) setRows(r.data as unknown as Row[]);
    else setErr(messageFor(r.data.code));
  }

  return (
    <section className="card">
      <header className="card-head">
        <h2>Print sign-in details</h2>
      </header>
      <div className="card-body stack-sm">
        <p className="muted no-print">
          For students who have not yet chosen their own password. Each gets a new temporary
          password; an earlier printout stops working.
        </p>
        <div className="inline-form no-print">
          <label>
            Class
            <select
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setRows(null);
              }}
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g || 'Students with no class'}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || inGroup.length === 0}
            onClick={make}
            {...hintProps('students.sign_in.sheet')}
          >
            {busy ? 'Making…' : 'Make the sheet'}
          </button>
          {rows && rows.length > 0 && <PrintButton />}
        </div>
        {inGroup.length > MAX && (
          <p className="hint no-print">Only the first {MAX} students fit on one sheet.</p>
        )}
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
        {rows && rows.length === 0 && (
          <p role="status" className="muted">
            Everyone here has chosen their own password. To give one of them a new one, open their
            page and reset it.
          </p>
        )}
        {rows && rows.length > 0 && (
          <>
            <p>
              <b>{title}</b> · Organization code: <b>{schoolCode}</b>
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Username</th>
                    <th>Password</th>
                    <th>Parent sign-in</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.userId}>
                      <td>{r.name}</td>
                      <td>{r.username}</td>
                      <td>
                        <span className="cred-pw">{r.tempPassword}</span>
                      </td>
                      <td>
                        {r.parent ? (
                          <>
                            {r.parent.login} ·{' '}
                            <span className="cred-pw">{r.parent.tempPassword}</span>
                          </>
                        ) : (
                          'Unchanged'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
