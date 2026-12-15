'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ContinuousTabs } from '@/components/watermelon/continuous-tabs';
import { messageFor, send } from '../../../lib/client';
import { fmtDate, pkr } from '../../../lib/format';
import { hintProps } from '../../../lib/hints';
import { Icon } from '../../icons';
import { InfoHint } from '../info-hint';
import { Person } from '../people-ui';
import { FEE_STATUS as STATUS } from './shared';

interface Row {
  id: string;
  voucherNo: number;
  title: string;
  amountMinor: number;
  balanceMinor: number;
  paidMinor: number;
  adjustmentsMinor?: number;
  dueOn: string;
  studentName: string;
  status: string;
  isSplit?: boolean;
}

// Only a voucher with nothing recorded against it can be deleted; the server checks again.
const deletable = (r: Row) => !r.paidMinor && !r.adjustmentsMinor;

export function FeesTable({ rows, canManage }: { rows: Row[]; canManage: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (status === 'all' || r.status === status) &&
      `${r.voucherNo} ${r.studentName} ${r.title}`.toLowerCase().includes(needle),
  );
  // Act only on ticked vouchers still on screen, so a search or filter never hides what is acted on.
  const chosen = shown.filter((r) => picked.has(r.id));
  const removable = canManage ? chosen.filter(deletable) : [];
  const allPicked = shown.length > 0 && chosen.length === shown.length;
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /** One PDF with a page (three copies) for every ticked voucher. */
  async function downloadChosen() {
    if (chosen.length > 1000)
      return setNote({ text: 'Pick up to 1,000 vouchers at a time.', error: true });
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch('/api/fees/vouchers/pdf', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: chosen.map((r) => r.id) }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { code?: string };
        setNote({ text: messageFor(data), error: true });
      } else {
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = chosen.length === 1 ? `voucher-${chosen[0]?.voucherNo}.pdf` : 'vouchers.pdf';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch {
      setNote({ text: messageFor('NETWORK'), error: true });
    }
    setBusy(false);
  }

  async function deleteChosen() {
    const n = removable.length;
    const skip = chosen.length - n;
    if (
      !window.confirm(
        `Delete ${n} voucher${n === 1 ? '' : 's'}?${skip ? ` ${skip} with a payment or adjustment will be kept.` : ''} This cannot be undone.`,
      )
    )
      return;
    setBusy(true);
    setNote(null);
    const { ok, data } = await send('POST', '/fees/vouchers/delete', {
      ids: removable.map((r) => r.id),
    });
    setBusy(false);
    if (!ok) return setNote({ text: messageFor(data.code), error: true });
    const kept = Number(data.kept);
    setPicked(new Set());
    setNote({
      text:
        `Deleted ${Number(data.deleted)} voucher${Number(data.deleted) === 1 ? '' : 's'}.` +
        (kept
          ? ` ${kept} kept because a payment or adjustment was recorded on ${kept === 1 ? 'it' : 'them'} meanwhile.`
          : ''),
    });
    router.refresh();
  }

  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Search by voucher number, student or title"
            aria-label="Search vouchers"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <ContinuousTabs
          ariaLabel="Filter by status"
          tabs={[
            { id: 'all', label: 'All' },
            { id: 'unpaid', label: 'Unpaid' },
            { id: 'partial', label: 'Part paid' },
            { id: 'overdue', label: 'Overdue' },
            { id: 'paid', label: 'Paid' },
          ]}
          defaultActiveId={status}
          onChange={setStatus}
        />
      </div>
      {chosen.length > 0 && (
        <div className="toolbar selection-bar">
          <span>
            <b>{chosen.length}</b> voucher{chosen.length === 1 ? '' : 's'} selected
          </span>
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              disabled={busy}
              onClick={() => setPicked(new Set())}
              {...hintProps('common.clear')}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={downloadChosen}
              {...hintProps('fees.download_selected')}
            >
              {busy ? 'Working…' : 'Download PDFs'}
            </button>
            {removable.length > 0 && (
              <button
                type="button"
                className="btn secondary small danger-text"
                disabled={busy}
                onClick={deleteChosen}
                {...hintProps('fees.delete_selected')}
              >
                {removable.length === chosen.length
                  ? 'Delete selected'
                  : `Delete ${removable.length} unpaid`}
              </button>
            )}
            {removable.length > 0 && <InfoHint id="fees.delete_selected" />}
          </div>
        </div>
      )}
      {note && (
        <p role={note.error ? 'alert' : 'status'} className={note.error ? 'alert' : 'muted'}>
          {note.text}
        </p>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="pick">
                <input
                  type="checkbox"
                  aria-label="Select every voucher shown"
                  checked={allPicked}
                  onChange={() =>
                    setPicked((p) => {
                      const n = new Set(p);
                      for (const r of shown) allPicked ? n.delete(r.id) : n.add(r.id);
                      return n;
                    })
                  }
                />
              </th>
              <th>No.</th>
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
                <td className="pick">
                  <input
                    type="checkbox"
                    aria-label={`Select voucher ${v.voucherNo} for ${v.studentName}`}
                    checked={picked.has(v.id)}
                    onChange={() => togglePick(v.id)}
                  />
                </td>
                <td>{v.voucherNo}</td>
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
                  <span className={`status ${STATUS[v.status]?.[1]}`}>
                    {v.isSplit ? 'Moved to installments' : STATUS[v.status]?.[0]}
                  </span>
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
