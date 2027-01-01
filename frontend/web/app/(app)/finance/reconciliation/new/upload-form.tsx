'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';
import { FileField } from '../../../file-field';

interface Mapping {
  dateFormat: string;
  date: string;
  description: string;
  reference: string | null;
  credit: string;
}
const FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'DD-MM-YYYY', 'DD-MMM-YYYY', 'MM/DD/YYYY'];
interface Done {
  id: string;
  lines: number;
  skipped: number;
  suggested: number;
  ambiguous: number;
  unmatched: number;
  errors: { line: number; message: string }[];
}

export function UploadForm({ saved }: { saved: Mapping | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const file = f.get('file') as File | null;
    if (!file || file.size === 0) {
      setBusy(false);
      return setError('Choose the statement file first.');
    }
    if (file.size > 2 * 1024 * 1024) {
      setBusy(false);
      return setError('That file is larger than 2 MB. Export a shorter period.');
    }
    const ref = String(f.get('reference') ?? '').trim();
    const res = await send('POST', '/fees/reconciliation/statements', {
      filename: file.name,
      csv: await file.text(),
      mapping: {
        dateFormat: String(f.get('dateFormat')),
        date: String(f.get('date')).trim(),
        description: String(f.get('description')).trim(),
        credit: String(f.get('credit')).trim(),
        ...(ref ? { reference: ref } : {}),
      },
      saveMapping: f.get('save') === 'on',
    });
    setBusy(false);
    if (res.ok) setDone(res.data as unknown as Done);
    else
      setError(
        fieldProblems(res.data, { mapping: 'Columns', csv: 'File' }) ?? messageFor(res.data.code),
      );
  }

  if (done)
    return (
      <section className="card card-body stack-sm" role="status">
        <h2>Statement read</h2>
        <p>
          {done.lines} money-in lines: {done.suggested} matched by voucher number or amount and
          date, {done.ambiguous} could belong to more than one payment, {done.unmatched} found no
          payment.
          {done.skipped > 0 && ` ${done.skipped} lines of money going out were left out.`}
        </p>
        {done.errors.length > 0 && (
          <div>
            <p className="alert">Some lines could not be read and were left out:</p>
            <ul>
              {done.errors.slice(0, 10).map((x) => (
                <li key={x.line}>
                  Line {x.line}: {x.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Link className="btn" href={`/finance/reconciliation/${done.id}`}>
          Review the matches
        </Link>
      </section>
    );

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Statement file (CSV)
        <FileField name="file" accept=".csv,text/csv" required />
      </label>
      <label>
        Date column (its heading in the file)
        <input name="date" defaultValue={saved?.date ?? 'Date'} required maxLength={80} />
      </label>
      <label>
        Date written as
        <select name="dateFormat" defaultValue={saved?.dateFormat ?? 'YYYY-MM-DD'}>
          {FORMATS.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <label>
        Narration column
        <input
          name="description"
          defaultValue={saved?.description ?? 'Description'}
          required
          maxLength={80}
        />
      </label>
      <label>
        Reference column <span className="hint">(optional)</span>
        <input name="reference" defaultValue={saved?.reference ?? ''} maxLength={80} />
      </label>
      <label>
        Money-received (credit) column
        <input name="credit" defaultValue={saved?.credit ?? 'Credit'} required maxLength={80} />
      </label>
      <label className="check">
        <input className="switch" type="checkbox" name="save" defaultChecked /> Remember these
        columns for next time
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Reading…' : 'Upload and match'}
        </button>
        <Link className="btn secondary" href="/finance/reconciliation">
          Cancel
        </Link>
      </div>
    </form>
  );
}
