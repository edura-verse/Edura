'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';

// os-s4: enter or change a tax table. Edura ships no rates: the accountant types the current slabs.

export interface Slab {
  fromMinor: number;
  fixedMinor: number;
  bps: number;
}
export interface TaxTable {
  id: string;
  name: string;
  basis: 'annual' | 'monthly';
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
  slabs: Slab[];
}

const rs = (minor: number) => String(minor / 100);
const blank = (): Row => ({ from: '', fixed: '', pct: '' });
type Row = { from: string; fixed: string; pct: string };

export function TaxTableForm({ table }: { table?: TaxTable }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(
    table
      ? table.slabs.map((s) => ({
          from: rs(s.fromMinor),
          fixed: rs(s.fixedMinor),
          pct: String(s.bps / 100),
        }))
      : [{ from: '0', fixed: '0', pct: '0' }],
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (i: number, k: keyof Row, v: string) =>
    setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    const body = {
      name: text('name'),
      basis: text('basis'),
      effectiveFrom: text('effectiveFrom'),
      effectiveTo: text('effectiveTo') || null,
      active: f.get('active') === 'on',
      slabs: rows.map((r) => ({
        fromMinor: Math.round(Number(r.from) * 100),
        fixedMinor: Math.round(Number(r.fixed || '0') * 100),
        bps: Math.round(Number(r.pct || '0') * 100),
      })),
    };
    const res = await send(
      table ? 'PUT' : 'POST',
      table ? `/payroll/tax-tables/${table.id}` : '/payroll/tax-tables',
      body,
    );
    setBusy(false);
    if (!res.ok) {
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, {
            slabs: 'Slabs',
            name: 'Name',
            effectiveFrom: 'In force from',
          }) ?? messageFor(res.data.code),
      });
      return;
    }
    setMsg({ ok: true, text: 'Saved.' });
    if (!table) setRows([{ from: '0', fixed: '0', pct: '0' }]);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Name
        <input
          name="name"
          required
          maxLength={80}
          defaultValue={table?.name}
          placeholder="e.g. Salaried persons, 2026-27"
        />
      </label>
      <label>
        Slabs are on
        <select name="basis" defaultValue={table?.basis ?? 'annual'}>
          <option value="annual">Yearly income (monthly pay × 12, tax ÷ 12)</option>
          <option value="monthly">Monthly income</option>
        </select>
      </label>
      <label>
        In force from
        <DateInput name="effectiveFrom" required defaultValue={table?.effectiveFrom} />
      </label>
      <label>
        In force until <span className="hint">(optional)</span>
        <DateInput name="effectiveTo" defaultValue={table?.effectiveTo ?? undefined} />
      </label>
      <fieldset className="choice">
        <legend>
          Slabs. The first must start at 0. Each row applies from its amount up to the next row.
        </legend>
        {rows.map((r, i) => (
          // The rows have no identity beyond their position.
          // biome-ignore lint/suspicious/noArrayIndexKey: ordered, editable list
          <div className="row" key={i}>
            <label>
              From income (PKR)
              <input
                type="number"
                min={0}
                step="0.01"
                required
                value={r.from}
                onChange={(e) => set(i, 'from', e.target.value)}
              />
            </label>
            <label>
              Fixed tax (PKR)
              <input
                type="number"
                min={0}
                step="0.01"
                value={r.fixed}
                onChange={(e) => set(i, 'fixed', e.target.value)}
              />
            </label>
            <label>
              Rate on the excess (%)
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={r.pct}
                onChange={(e) => set(i, 'pct', e.target.value)}
              />
            </label>
            {rows.length > 1 && (
              <button
                type="button"
                className="btn small secondary danger-text"
                onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <div className="row">
          <button
            type="button"
            className="btn small secondary"
            disabled={rows.length >= 30}
            onClick={() => setRows((x) => [...x, blank()])}
          >
            Add a slab
          </button>
        </div>
      </fieldset>
      {table && (
        <label className="check">
          <input className="switch" type="checkbox" name="active" defaultChecked={table.active} />
          <span>In use</span>
        </label>
      )}
      {!table && <input type="hidden" name="active" value="on" />}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : table ? 'Save' : 'Add tax table'}
        </button>
      </div>
    </form>
  );
}
