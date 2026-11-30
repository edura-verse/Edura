import { describe, expect, it } from 'vitest';
import { FORBIDDEN, ROUTE_TOOLS } from './allowlist.js';

describe('MCP allowlist', () => {
  it('names are unique and snake_case; path params are described; required names exist', () => {
    const names = ROUTE_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of ROUTE_TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z_]{2,40}$/);
      const inPath = [...t.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
      expect(Object.keys(t.params ?? {}).sort()).toEqual(inPath.sort());
      for (const r of t.required ?? []) expect(Object.keys(t.query ?? {})).toContain(r);
    }
  });

  it('nothing forbidden is allowlisted', () => {
    for (const t of ROUTE_TOOLS)
      expect(
        FORBIDDEN.some((r) => r.test(t.path)),
        t.path,
      ).toBe(false);
  });

  it('the forbidden list catches what it is meant to', () => {
    for (const p of [
      '/student-tools/export/students.xlsx',
      '/files/x',
      '/messages/stream',
      '/auth/account',
      '/members/u/logins',
      '/quizzes/bank',
    ])
      expect(
        FORBIDDEN.some((r) => r.test(p)),
        p,
      ).toBe(true);
  });
});
