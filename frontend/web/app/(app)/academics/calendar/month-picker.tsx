'use client';

import { useRouter } from 'next/navigation';

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2000, i, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }),
);

/** Month and year dropdowns: jump straight to any month (keeps the category filter). */
export function MonthPicker({ month, category }: { month: string; category?: string }) {
  const router = useRouter();
  const [y, m] = month.split('-').map(Number);
  const now = new Date().getFullYear();
  const years = Array.from({ length: 11 }, (_, i) => now - 5 + i);
  if (!years.includes(y)) {
    years.push(y);
    years.sort((a, b) => a - b);
  }
  const go = (year: number, mon: number) => {
    const p = new URLSearchParams({ month: `${year}-${String(mon).padStart(2, '0')}` });
    if (category) p.set('category', category);
    router.push(`/academics/calendar?${p}`);
  };
  return (
    <span className="cal-pick">
      <select aria-label="Month" value={m} onChange={(e) => go(y, Number(e.target.value))}>
        {MONTHS.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </select>
      <select aria-label="Year" value={y} onChange={(e) => go(Number(e.target.value), m)}>
        {years.map((yr) => (
          <option key={yr} value={yr}>
            {yr}
          </option>
        ))}
      </select>
    </span>
  );
}
