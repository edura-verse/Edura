import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { textArray } from './sql.js';

/** Question prompts that read alike (pg_trgm similarity), found in the institute's question bank. */
export interface SimilarBank {
  id: string;
  prompt: string;
  score: number;
}

/** Default: 0.55 is "the same question, reworded"; plain topic overlap scores far lower. */
export const SIMILAR_AT = 0.55;

/**
 * For each text, the bank questions that read like it (best first, at most 3). The `%` operator uses
 * the existing GIN trigram index on question_bank.prompt (migration 0036); similarity() then decides.
 */
export async function similarInBank(
  tx: Tx,
  prompts: string[],
  at = SIMILAR_AT,
): Promise<SimilarBank[][]> {
  await tx.execute(sql`select set_config('pg_trgm.similarity_threshold', ${String(at)}, true)`);
  const out: SimilarBank[][] = [];
  for (const p of prompts) {
    if (p.trim().length < 8) {
      out.push([]);
      continue;
    }
    const { rows } = await tx.execute<{ id: string; prompt: string; score: number }>(sql`
      select b.id, b.prompt, similarity(b.prompt, ${p})::float8 as score
      from question_bank b where not b.archived and b.prompt % ${p}
      order by score desc limit 3`);
    out.push(rows.filter((r) => r.score >= at));
  }
  return out;
}

/** Pairs of the given texts that read alike (index pairs), compared inside the database. */
export async function similarAmong(tx: Tx, texts: string[], at = SIMILAR_AT) {
  if (texts.length < 2) return [] as { a: number; b: number; score: number }[];
  const { rows } = await tx.execute<{ a: number; b: number; score: number }>(sql`
    with t as (select p, (i - 1)::int as i from unnest(${textArray(texts)}) with ordinality as x(p, i))
    select x.i as a, y.i as b, similarity(x.p, y.p)::float8 as score
    from t x join t y on x.i < y.i
    where length(x.p) >= 8 and length(y.p) >= 8 and similarity(x.p, y.p) >= ${at}
    order by score desc`);
  return rows;
}

/** The text a question is known by in the bank and in duplicate checks. */
export function promptOf(q: { type: string; prompt: string; body: unknown }): string {
  if (q.prompt.trim()) return q.prompt.trim();
  const b = q.body as { text?: string };
  if (q.type === 'fill_blank' && b.text) return b.text.replace(/\{\{[^}]*\}\}/g, '____');
  if (q.type === 'matching') return 'Match the columns';
  return '';
}
