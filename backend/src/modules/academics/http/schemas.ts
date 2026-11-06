import { z } from 'zod';

export const uuid = z.string().uuid();
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'not a real date');
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const name = z.string().trim().min(1).max(100);
export const text = (n = 500) => z.string().trim().max(n);
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

// Pakistani mobile numbers: 03xx xxxxxxx, +92 3xx xxxxxxx, 0092 / 92 prefixes. Stored as +923xxxxxxxxx.
export const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .refine((v) => /^(\+92|0092|92|0)3\d{9}$/.test(v), 'must be a Pakistani mobile number')
  .transform((v) => `+92${v.slice(-10)}`);
