'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';

/** What a row shows: its text, a dropdown's chosen option (not every option), and typed values. */
function rowText(tr: HTMLElement) {
  let s = tr.textContent ?? '';
  for (const el of tr.querySelectorAll('select'))
    s = s.replace(el.textContent ?? '', ` ${el.selectedOptions[0]?.text ?? ''} `);
  for (const el of tr.querySelectorAll('input')) s += ` ${el.value}`;
  return s.toLowerCase();
}

/**
 * A search box for a server-rendered table: it hides the rows that do not contain every word typed,
 * so any column (name, roll no., code, status...) is searchable without each page wiring it up.
 */
export function TableSearch({
  total,
  title,
  count,
  unit,
  children,
}: {
  total: number;
  /** The card's heading, shown left of the search box. */
  title?: string;
  /** The count chip beside the heading, e.g. "13 classes". */
  count?: string;
  /** Singular and plural row name: adds a "Showing all 13 classes" footer. */
  unit?: [string, string];
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(total);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-filter when the server sends new rows
  useEffect(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const tr of box.current?.querySelectorAll<HTMLElement>('tbody tr') ?? []) {
      const hit = words.every((w) => rowText(tr).includes(w));
      tr.hidden = !hit;
      if (hit) n++;
    }
    setShown(n);
  }, [q, children]);

  return (
    <>
      <div className="toolbar">
        {title && (
          <h2 className="table-title">
            {title}
            {count && <span className="count-chip">{count}</span>}
          </h2>
        )}
        <label className={title ? 'search end' : 'search'}>
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Search this list"
            aria-label="Search this list"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        {q.trim() && (
          <span className="muted">
            {shown} of {total}
          </span>
        )}
      </div>
      <div ref={box}>{children}</div>
      {shown === 0 && <p className="empty-state">Nothing matches “{q.trim()}”.</p>}
      {unit && shown > 0 && (
        <p className="table-foot">
          Showing {shown === total ? `all ${total}` : `${shown} of ${total}`}{' '}
          {total === 1 ? unit[0] : unit[1]}
        </p>
      )}
    </>
  );
}
