import { sql } from 'drizzle-orm';
import type { Cell } from '../domain/registry.js';

export const num = (v: unknown): number => Number(v ?? 0);
export const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
export const txt = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** Adds up the columns at `at` over the rows (a totals row; other cells empty). */
export function totalsRow(rows: Cell[][], width: number, label: string, at: number[]): Cell[] {
  const t: Cell[] = Array.from({ length: width }, () => null);
  t[0] = label;
  for (const i of at)
    t[i] = rows.reduce((s, r) => s + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0);
  return t;
}

/** The class a student is in this year ("Grade 3 · A"), as a lateral join alias `cls` (id, label). */
export const currentClass = (studentIdCol: ReturnType<typeof sql.raw>) => sql`
  left join lateral (
    select c.id, c.name || ' · ' || sec.name as label
    from class_enrolments e
    join academic_sessions x on x.id = e.session_id and x.is_current
    join classes c on c.id = e.class_id
    join sections sec on sec.id = c.section_id
    where e.student_user_id = ${studentIdCol} and e.status = 'enrolled' limit 1) cls on true`;
