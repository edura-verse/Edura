import { expect, it } from 'vitest';
import { approvalKind } from '../src/platform/approvals/registry.js';
import { jobHandler } from '../src/platform/jobs/registry.js';
import { loadRegistrations } from '../src/platform/registrations.js';

// Its own file: the registries are module state, and this one needs them untouched.
it('the real call loads the platform registrations (the escalation job; the demo kind only under test)', async () => {
  const files = await loadRegistrations();
  expect(files.some((f) => /approvals[\\/]register\.(ts|js)$/.test(f))).toBe(true);
  expect(jobHandler('approvals.escalate')?.options.schedule).toBe('daily');
  expect(approvalKind('demo')).toBeDefined(); // NODE_ENV=test
  expect(await loadRegistrations()).toBe(files); // loaded once
});
