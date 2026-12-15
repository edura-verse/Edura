import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/modules/identity/application/sessions.service.js';
import { AuditSeals } from '../src/platform/audit/seals.js';
import { SecurityService } from '../src/platform/security/security.service.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Security spec, Layer 3: what a signed-in person does heats `user:<id>`; hot shortens the
// password-check window, burning signs them out everywhere and locks the account. Plus the audit seals.
let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
let seals: AuditSeals;
// A running clock pinned to noon in Karachi, so an Owner's writes never count as night writes
// whatever time the suite happens to run.
const started = Date.now();
const midday = () => Date.parse('2026-12-15T07:00:00Z') + (Date.now() - started);
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  seals = h.app.get(AuditSeals);
  sec.sleep = async () => undefined;
  sec.now = midday;
}, 120_000);
afterAll(() => h?.close());

const NEW_PASSWORD = 'a brand new password';
const kid = async () => {
  const k = await h.student(h.adminA);
  const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
  return { ...k, cookie };
};
const heat = (userId: string) => sec.score(`user:${userId}`);
const ageStepUp = (cookie: string, minutes: number) =>
  h.db.withPlatform({ actor: 'test', action: 'test.age', reason: 'age step-up' }, (tx) =>
    tx.execute(
      sql`update sessions set step_up_at = now() - ${`${minutes} minutes`}::interval where token_hash = ${hashToken(cookie.split('=')[1] as string)}`,
    ),
  );
const membershipOf = async (username: string) => {
  const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
    username: string;
    membershipId: string;
  }[];
  return rows.find((r) => r.username === username)?.membershipId as string;
};

describe('user heat', () => {
  it('a refused permission adds 1, a page outside your rights is not free to probe', async () => {
    const k = await kid();
    expect((await h.call('GET', '/members', k.cookie)).statusCode).toBe(403);
    expect(heat(k.userId)).toBeCloseTo(1, 1);
  });

  it('20 missing records in a minute add 5, once', async () => {
    const k = await kid();
    for (let i = 0; i < 25; i++)
      expect((await h.call('GET', `/files/${randomUUID()}`, k.cookie)).statusCode).toBe(404);
    expect(heat(k.userId)).toBeCloseTo(5, 1);
  });

  it('exports beyond the second in 10 minutes add 10 each', async () => {
    const owner = (await h.login({ email: h.B.ownerEmail, password: PASSWORD })).cookie;
    const id = h.B.ownerUserId;
    const before = heat(id);
    for (let i = 0; i < 3; i++)
      expect((await h.call('GET', '/student-tools/export/students.xlsx', owner)).statusCode).toBe(
        200,
      );
    expect(heat(id) - before).toBeCloseTo(10, 0);
    sec.clearUser(id);
  });

  it('resetting a password adds 5 to the person who did it', async () => {
    const k = await kid();
    const before = heat(h.A.ownerUserId);
    const owner = (await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie;
    const m = await membershipOf(k.username);
    expect((await h.call('POST', `/people/${m}/reset-password`, owner)).statusCode).toBe(200);
    expect(heat(h.A.ownerUserId) - before).toBeCloseTo(5, 0);
    sec.clearUser(h.A.ownerUserId);
  });

  it('an Owner writing at 2 am (organization time) adds 2, at most 10 times an hour', async () => {
    const owner = (await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie;
    const id = h.A.ownerUserId;
    sec.clearUser(id);
    // 02:00 in Asia/Karachi (UTC+5) is 21:00 UTC the day before.
    const twoAm = Date.parse('2026-12-14T21:00:00Z');
    sec.now = () => twoAm;
    try {
      for (let i = 0; i < 12; i++)
        expect(
          (await h.call('POST', '/auth/step-up', owner, { password: PASSWORD })).statusCode,
        ).toBe(204);
      // Each step-up during the night is a write; only 10 count.
      expect(heat(id)).toBeCloseTo(20, 0);
    } finally {
      sec.now = midday;
      sec.clearUser(id);
    }
  });

  it('a hot person must have confirmed the password in the last minute', async () => {
    const owner = (await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie;
    const k = await kid();
    const m = await membershipOf(k.username);
    await ageStepUp(owner, 2);
    expect((await h.call('POST', `/people/${m}/reset-password`, owner)).statusCode).toBe(200);
    for (let i = 0; i < 3; i++) sec.userEvent(h.A.ownerUserId, 'export'); // 30+: hot
    await ageStepUp(owner, 2);
    const refused = await h.call('POST', `/people/${m}/reset-password`, owner);
    expect(refused.json().code).toBe('AUTH_STEP_UP_REQUIRED');
    sec.clearUser(h.A.ownerUserId);
  });

  it('burning signs the person out everywhere and locks the account, trusted device or not', async () => {
    const k = await kid();
    expect((await h.call('GET', '/auth/me', k.cookie)).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) sec.userEvent(k.userId, 'export'); // 100: burning
    await sec.settled();
    expect((await h.call('GET', '/auth/me', k.cookie)).statusCode).toBe(401);
    const again = await h.login({ school: h.A.slug, username: k.username, password: NEW_PASSWORD });
    expect(again.res.statusCode).toBe(401);
    expect(again.res.json().code).toBe('AUTH_INVALID_CREDENTIALS');
  });
});

describe('audit seals', () => {
  const tomorrow = () => Date.now() + 26 * 3_600_000;

  it('seals each finished day, verifies, and finds an edited row', async () => {
    // Something worth auditing today.
    const k = await kid();
    await h.call('POST', `/people/${await membershipOf(k.username)}/reset-password`, h.adminA);
    seals.now = tomorrow;
    try {
      expect(await seals.sealDue()).toBeGreaterThan(0);
      const mine = async () =>
        (await seals.verify()).filter((p) => p.startsWith(h.A.institutionId));
      expect(await mine()).toEqual([]);

      // A database owner edits history (the app roles cannot: the log is append-only for them).
      const c = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
      await c.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [h.A.institutionId]);
        const r = await c.query(
          `update audit_log set action = 'nothing.happened' where id = (select id from audit_log order by at desc limit 1)`,
        );
        expect(r.rowCount).toBe(1);
        await c.query('commit');
      } finally {
        await c.end();
      }
      const problems = await mine();
      expect(
        problems.some((p) => p.startsWith(h.A.institutionId) && p.endsWith('rows changed')),
      ).toBe(true);
    } finally {
      seals.now = () => Date.now();
    }
  });

  it('the app cannot change or remove a seal', async () => {
    // drizzle wraps the database error; the reason is in `cause`.
    const why = (p: Promise<unknown>) =>
      p.then(
        () => 'allowed',
        (e: Error & { cause?: Error }) => e.cause?.message ?? e.message,
      );
    expect(
      await why(
        h.db.withPlatform({ actor: 'test', action: 'test.seal', reason: 'try to edit' }, (tx) =>
          tx.execute(sql`update audit_seals set hash = 'x'`),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(await why(h.db.global((tx) => tx.execute(sql`delete from audit_seals`)))).toMatch(
      /permission denied/,
    );
  });
});
