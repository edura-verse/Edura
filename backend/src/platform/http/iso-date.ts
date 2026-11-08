import { z } from 'zod';

/** A real calendar date, YYYY-MM-DD. "2026-02-30" is refused, not quietly rolled over to 2 March. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
  }, 'not a real date');
