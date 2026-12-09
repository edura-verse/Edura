import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { problem } from '../src/platform/errors/app-error.js';
import {
  canonicalCode,
  ERROR_CATALOG,
  type ErrorCode,
} from '../src/platform/errors/error-codes.js';

const codes = Object.keys(ERROR_CATALOG) as ErrorCode[];

it('every error carries a Google canonical code', () => {
  for (const c of codes) expect(canonicalCode(c), c).not.toBe('UNKNOWN');
  expect(problem('RESULTS_LOCKED').canonicalCode).toBe('FAILED_PRECONDITION');
  expect(problem('PEOPLE_USERNAME_TAKEN').canonicalCode).toBe('ALREADY_EXISTS');
  expect(problem('PLAN_STUDENT_LIMIT').canonicalCode).toBe('RESOURCE_EXHAUSTED');
  expect(problem('RESOURCE_NOT_FOUND').canonicalCode).toBe('NOT_FOUND');
});

it('docs/api-errors.md lists every code with its HTTP status and Google code', () => {
  const doc = readFileSync(new URL('../../docs/api-errors.md', import.meta.url), 'utf8');
  const rows = new Map(
    [...doc.matchAll(/^\| `([A-Z_]+)` \| (\d+) \| `([A-Z_]+)` \|/gm)].map((m) => [
      m[1],
      `${m[2]} ${m[3]}`,
    ]),
  );
  const want = new Map(codes.map((c) => [c, `${ERROR_CATALOG[c].status} ${canonicalCode(c)}`]));
  expect(Object.fromEntries(rows)).toEqual(Object.fromEntries(want));
});
