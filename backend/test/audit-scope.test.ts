import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit } from '../src/platform/audit/audit.js';
import { harness, uniq } from './harness.js';

// QA round 2, issue 22: only the Super Admin (and Institute Administrator) reads the whole log;
// other roles read their own campus, and incident entries follow the incident's privacy.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

interface Log {
  scope: 'organization' | 'campus';
  rows: { entityId: string | null; campus: { id: string } | null; text: string }[];
}

const staffWith = async (roleKey: string) => {
  const email = `${roleKey}-${uniq()}@example.test`;
  const made = await h.ok<{ tempPassword: string }>(
    h.call('POST', '/people/staff', h.adminA, {
      name: `The ${roleKey}`,
      email,
      roleKey,
      details: { salaryMinor: 100000 },
    }),
    201,
  );
  return h.signIn({ email }, made.tempPassword);
};
const log = (cookie: string) => h.ok<Log>(h.call('GET', '/audit/log?limit=500', cookie));

describe('who reads the audit log', () => {
  it('scopes entries by role and keeps incidents private', async () => {
    const principal = await staffWith('principal');
    const campusAdmin = await staffWith('campus_admin');
    const hr = await staffWith('librarian'); // no audit:read at all
    // One organization-wide entry (no campus), written as the Super Admin.
    await h.db.withTenant(
      { tenantId: h.A.institutionId, actorUserId: h.A.ownerUserId, campus: { orgLevel: true } },
      (tx) =>
        recordAudit(tx, {
          institutionId: h.A.institutionId,
          actorUserId: h.A.ownerUserId,
          action: 'billing.plan_changed',
          entityType: 'organization',
          entityId: 'org-wide-marker',
        }),
    );
    const incident = await h.ok<{ id: string }>(
      h.call('POST', '/incidents', h.adminA, {
        category: 'safety',
        severity: 'high',
        description: 'Something private happened in the yard',
        occurredAt: new Date().toISOString(),
      }),
      201,
    );
    const has = (l: Log, id: string) => l.rows.some((r) => r.entityId === id);

    const owner = await log(h.adminA);
    expect(owner.scope).toBe('organization');
    expect(has(owner, 'org-wide-marker')).toBe(true);
    expect(has(owner, incident.id)).toBe(true);

    for (const cookie of [principal, campusAdmin]) {
      const theirs = await log(cookie);
      expect(theirs.scope).toBe('campus');
      expect(theirs.rows.length).toBeGreaterThan(0);
      expect(theirs.rows.every((r) => r.campus?.id === h.A.campusId)).toBe(true);
      expect(has(theirs, 'org-wide-marker')).toBe(false);
      // Both manage incidents, so both may read that entry.
      expect(has(theirs, incident.id)).toBe(true);
    }
    expect((await h.call('GET', '/audit/log', hr)).statusCode).toBe(403);

    // A role that reads the log but does not manage incidents sees none it has no part in.
    const role = await h.ok<{ id: string }>(
      h.call('POST', '/roles', h.adminA, {
        name: `Auditor ${uniq()}`,
        permissions: ['audit:read', 'incidents:report'],
      }),
      201,
    );
    const roles = await h.ok<{ id: string; key: string }[]>(h.call('GET', '/roles', h.adminA));
    const auditor = await staffWith(roles.find((r) => r.id === role.id)?.key as string);
    expect(has(await log(auditor), incident.id)).toBe(false);
    for (const path of ['/audit', '/audit/log'])
      expect((await h.call('GET', `${path}?entityType=incident`, auditor)).body).not.toContain(
        incident.id,
      );
  }, 120_000);
});
