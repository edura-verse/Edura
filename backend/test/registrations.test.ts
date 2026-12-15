import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  approvalKind,
  approvalKinds,
  clearApprovalKinds,
  registerApprovalKind,
} from '../src/platform/approvals/registry.js';
import { clearJobHandlers, jobHandler, registerJobHandler } from '../src/platform/jobs/registry.js';
import { loadRegistrations } from '../src/platform/registrations.js';

const noop = async () => undefined;
const kind = (k: string) => ({
  kind: k,
  title: k,
  defaultPolicy: { steps: [{ permission: 'finance:manage' as const }] },
  onApproved: noop,
  onRejected: noop,
});

describe('approval kind registry', () => {
  it('accepts a valid kind and refuses bad ones at registration (boot), not at request time', () => {
    clearApprovalKinds();
    registerApprovalKind(kind('fee_refund'));
    expect(approvalKind('fee_refund')?.title).toBe('fee_refund');
    expect(approvalKinds()).toHaveLength(1);
    expect(() => registerApprovalKind(kind('Fee Refund'))).toThrow(/snake_case/);
    expect(() =>
      registerApprovalKind({ ...kind('empty_steps'), defaultPolicy: { steps: [] } }),
    ).toThrow(/1 to 5 steps/);
    expect(() =>
      registerApprovalKind({
        ...kind('bad_perm'),
        defaultPolicy: { steps: [{ permission: 'nope:nope' as never }] },
      }),
    ).toThrow(/unknown permission/);
    expect(() =>
      registerApprovalKind({
        ...kind('always_skipped'),
        defaultPolicy: { steps: [{ permission: 'finance:manage', minAmountMinor: 100 }] },
      }),
    ).toThrow(/no minimum/);
    expect(() =>
      registerApprovalKind({
        ...kind('bad_min'),
        defaultPolicy: {
          steps: [
            { permission: 'finance:manage' },
            { permission: 'approvals:manage', minAmountMinor: -5 },
          ],
        },
      }),
    ).toThrow(/paisa/);
    expect(() =>
      registerApprovalKind({
        ...kind('bad_days'),
        defaultPolicy: { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 0 },
      }),
    ).toThrow(/days/);
    expect(() => registerApprovalKind(kind('fee_refund'))).toThrow(/already registered/);
  });
});

describe('job handler registry', () => {
  it('validates the kind, maxAttempts and duplicates', () => {
    clearJobHandlers();
    const h = async () => undefined;
    registerJobHandler('mod.thing', h, { payload: z.object({}), title: 'Thing' });
    registerJobHandler('mod.thing', h); // the same module imported twice is fine
    expect(jobHandler('mod.thing')?.options.title).toBe('Thing');
    expect(() => registerJobHandler('mod.thing', async () => undefined)).toThrow(
      /already registered/,
    );
    expect(() => registerJobHandler('Bad Kind', h)).toThrow(/module.action/);
    expect(() => registerJobHandler('mod.many', h, { maxAttempts: 11 })).toThrow(/maxAttempts/);
    expect(() => registerJobHandler('mod.none', h, { maxAttempts: 0 })).toThrow(/maxAttempts/);
  });
});

describe('loadRegistrations', () => {
  it('imports modules/<name>/register.js of every module, in name order, and ignores the rest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'edura-reg-'));
    try {
      (globalThis as { __loaded?: string[] }).__loaded = [];
      for (const m of ['zeta', 'alpha', 'plain']) mkdirSync(join(dir, m));
      for (const m of ['zeta', 'alpha'])
        writeFileSync(join(dir, m, 'register.js'), `globalThis.__loaded.push('${m}');\n`);
      writeFileSync(join(dir, 'plain', 'other.js'), 'throw new Error("must not load");\n');
      writeFileSync(join(dir, 'file.js'), 'throw new Error("must not load");\n');
      const files = await loadRegistrations(dir);
      expect(files.filter((f) => f.startsWith(dir)).map((f) => f.slice(dir.length))).toEqual([
        '/alpha/register.js',
        '/zeta/register.js',
      ]);
      expect((globalThis as { __loaded?: string[] }).__loaded).toEqual(['alpha', 'zeta']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
