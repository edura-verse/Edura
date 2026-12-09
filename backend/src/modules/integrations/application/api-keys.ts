import { createHash, randomBytes } from 'node:crypto';

/** Read-only public API keys (spec 2026-12-08 §6). Only the sha256 of a key is ever stored. */
export const API_KEY_PREFIX = 'edura_sk_';

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

export function newApiKey() {
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, hash: hashKey(key), prefix: key.slice(0, 12) };
}

/** The lists a key may read (plan 2026-12-09 D1). `exams` covers /exams and /exam-results. */
export const API_SCOPES = [
  'students',
  'staff',
  'classes',
  'attendance',
  'fee_vouchers',
  'payments',
  'exams',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];
