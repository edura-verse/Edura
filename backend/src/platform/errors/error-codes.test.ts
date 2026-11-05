import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG, ERROR_CODES } from './error-codes.js';

const root = new URL('../../..', import.meta.url).pathname; // backend/
const docs = readFileSync(join(root, '..', 'docs', 'api-errors.md'), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

describe('error catalog', () => {
  it('has well-formed, domain-prefixed codes with 4xx/5xx statuses and titles', () => {
    for (const code of ERROR_CODES) {
      expect(code, code).toMatch(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/);
      const { status, title } = ERROR_CATALOG[code];
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
      expect(title.length, code).toBeGreaterThan(5);
    }
  });

  it('docs/api-errors.md lists every code with the same HTTP status', () => {
    for (const code of ERROR_CODES) {
      const row = new RegExp(`\\| \`${code}\` \\| ${ERROR_CATALOG[code].status} \\|`);
      expect(
        docs,
        `${code} missing or wrong status in docs/api-errors.md (update the page)`,
      ).toMatch(row);
    }
    const documented = [...docs.matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map((m) => m[1]);
    expect(documented.sort()).toEqual([...ERROR_CODES].sort());
  });

  it('no source file throws a bare Nest exception or a string-coded error', () => {
    const banned =
      /new (BadRequest|Unauthorized|Forbidden|NotFound|MethodNotAllowed|Conflict|PayloadTooLarge|UnsupportedMediaType|InternalServerError|ServiceUnavailable|Http)Exception\(/;
    const offenders = sources(join(root, 'src'))
      .filter((f) => !f.endsWith('errors/app-error.ts'))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
