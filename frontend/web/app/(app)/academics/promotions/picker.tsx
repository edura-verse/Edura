'use client';

import { useState } from 'react';

type Row = { id: string; name: string };

/**
 * Class by class, step 1: pick both years and a class of the "From" year. The class list follows
 * "From year" without reloading the page; "Review students" opens the review on its own page.
 */
export function ClassPicker({
  years,
  classesByYear,
  from: from0,
  to: to0,
  classId: classId0,
}: {
  years: Row[];
  classesByYear: Record<string, Row[]>;
  from?: string;
  to?: string;
  classId?: string;
}) {
  const [from, setFrom] = useState(from0 ?? '');
  const classes = from ? (classesByYear[from] ?? []) : [];
  return (
    <form
      method="get"
      action="/academics/promotions/review"
      className="inline-form form card card-body"
    >
      <label>
        From year
        <select name="from" value={from} onChange={(e) => setFrom(e.target.value)} required>
          <Opts rows={years} />
        </select>
      </label>
      <label>
        To year
        <select name="to" defaultValue={to0 ?? ''} required>
          <Opts rows={years} />
        </select>
      </label>
      <label>
        Class
        {/* key: a new "From year" starts the class choice over. */}
        <select
          key={from}
          name="classId"
          defaultValue={from === from0 ? (classId0 ?? '') : ''}
          disabled={!from}
          required
        >
          <Opts rows={classes} />
        </select>
      </label>
      <button className="btn" type="submit">
        Review students
      </button>
      {from && classes.length === 0 && (
        <p className="notice">
          That year has no classes. Add them under Classes &amp; Year Groups first.
        </p>
      )}
    </form>
  );
}

function Opts({ rows }: { rows: Row[] }) {
  return (
    <>
      <option value="">Choose…</option>
      {rows.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </>
  );
}
