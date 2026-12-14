import { sql } from 'drizzle-orm';
import { money } from '../../fees/application/voucher-pdf.js';
import { type ClearanceProvider, registerClearanceProvider } from '../domain/clearance-registry.js';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The checks HR ships with. Assets (Stage 8) and anything else register their own. */
export const BUILT_IN_PROVIDERS: ClearanceProvider[] = [
  {
    key: 'library_books',
    label: 'Library books returned',
    async check(tx, userId) {
      const [r] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from book_loans where borrower_user_id = ${userId} and returned_on is null`,
        )
      ).rows;
      const n = r?.n ?? 0;
      return n
        ? { ok: false, detail: `${plural(n, 'book is', 'books are')} not returned` }
        : { ok: true, detail: 'No books out' };
    },
  },
  {
    // A staff member who is also a parent holds one account with a guardian membership.
    key: 'children_fees',
    label: "Fee dues of the staff member's children",
    async check(tx, userId) {
      const [r] = (
        await tx.execute<{ n: number; due: number }>(sql`
          select count(*)::int as n, coalesce(sum(b.balance_minor), 0)::bigint::int as due
          from guardian_links gl join fee_voucher_balances b on b.student_user_id = gl.student_user_id
          where gl.guardian_user_id = ${userId} and b.balance_minor > 0`)
      ).rows;
      return r?.n
        ? {
            ok: false,
            detail: `${plural(r.n, 'voucher', 'vouchers')} unpaid, ${money(r.due)} outstanding`,
          }
        : { ok: true, detail: 'No fees outstanding' };
    },
  },
];

/** Keys and ID card have nothing to check against: HR ticks them. */
export const MANUAL_ITEMS = [{ key: 'keys', label: 'Keys and ID card handed back' }] as const;

let done = false;
/** Registers the built-in providers once per process (several test apps share one registry). */
export function registerBuiltInClearance() {
  if (done) return;
  done = true;
  for (const p of BUILT_IN_PROVIDERS) registerClearanceProvider(p);
}
