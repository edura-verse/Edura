'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { fmtDate } from '../../../../lib/format';
import { KINDS, postPdf } from './shared';

export interface Cert {
  id: string;
  student: string;
  className: string | null;
  kind: string;
  title: string;
  issuedOn: string;
  serial: string;
  revoked: boolean;
}

/** The certificates list: download one or the ticked ones as one PDF, revoke with an in-page check. */
export function CertificatesTable({ rows, fresh }: { rows: Cert[]; fresh: string[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const allPicked = rows.length > 0 && picked.size === rows.length;

  async function download(ids: string[]) {
    setBusy(true);
    setNote(null);
    const err = await postPdf(
      '/certificates/pdf',
      { ids },
      ids.length === 1 ? 'certificate.pdf' : 'certificates.pdf',
    );
    setBusy(false);
    if (err) setNote({ text: err, error: true });
  }

  async function revoke(id: string) {
    setBusy(true);
    setNote(null);
    const res = await send('POST', `/certificates/${id}/revoke`);
    setBusy(false);
    setConfirming(null);
    if (!res.ok) return setNote({ text: messageFor(res.data.code), error: true });
    setNote({ text: 'Certificate revoked. It no longer shows for the student.' });
    router.refresh();
  }

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <section className="card">
      {fresh.length > 0 && (
        <div className="toolbar selection-bar">
          <span>
            <b>{fresh.length}</b> certificate{fresh.length === 1 ? '' : 's'} issued.
          </span>
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => download(fresh)}
          >
            {busy ? 'Working…' : 'Download them'}
          </button>
        </div>
      )}
      {picked.size > 0 && (
        <div className="toolbar selection-bar">
          <span>
            <b>{picked.size}</b> selected
          </span>
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              disabled={busy}
              onClick={() => setPicked(new Set())}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => download([...picked])}
            >
              {busy ? 'Working…' : 'Download selected'}
            </button>
          </div>
        </div>
      )}
      {note && (
        <p role={note.error ? 'alert' : 'status'} className={note.error ? 'alert' : 'notice-ok'}>
          {note.text}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="empty-state">No certificates yet. Issue some to get started.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="pick">
                  <input
                    type="checkbox"
                    aria-label="Select every certificate"
                    checked={allPicked}
                    onChange={() =>
                      setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))
                    }
                  />
                </th>
                <th>Student</th>
                <th>Class</th>
                <th>Title</th>
                <th>Kind</th>
                <th>Issued on</th>
                <th>Serial</th>
                <th className="actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="pick">
                    <input
                      type="checkbox"
                      aria-label={`Select ${c.title} for ${c.student}`}
                      checked={picked.has(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                  </td>
                  <td>{c.student}</td>
                  <td>{c.className ?? '—'}</td>
                  <td>
                    {c.title} {c.revoked && <span className="status danger">Revoked</span>}
                  </td>
                  <td>{KINDS[c.kind]?.label ?? c.kind}</td>
                  <td>{fmtDate(c.issuedOn)}</td>
                  <td>{c.serial}</td>
                  <td className="actions">
                    <div className="row">
                      <a
                        className="btn small secondary"
                        href={`/api/certificates/${c.id}/pdf`}
                        download
                      >
                        Download PDF
                      </a>
                      {!c.revoked &&
                        (confirming === c.id ? (
                          <>
                            <span>Revoke?</span>
                            <button
                              type="button"
                              className="btn small secondary danger-text"
                              disabled={busy}
                              onClick={() => revoke(c.id)}
                            >
                              Yes, revoke
                            </button>
                            <button
                              type="button"
                              className="btn small secondary"
                              onClick={() => setConfirming(null)}
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn small secondary danger-text"
                            onClick={() => setConfirming(c.id)}
                          >
                            Revoke
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
