import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PortalService } from '../src/modules/portal/application/portal.service.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { TEST_ENCRYPTION_KEY } from './fixtures.js';
import { harness, uniq } from './harness.js';

// QA round 2, issues 10, 11, 12, 13 and 15: a student import must never drop a class silently,
// must say which row and why, and must leave no student waiting with no quote to approve.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let portal: PortalService;
const staff = { id: 'x', email: 'ops@edura.test', name: 'Ops' };

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
  portal = new PortalService(h.db, new SecretBox(TEST_ENCRYPTION_KEY), { send: async () => {} });
}, 120_000);
afterAll(async () => {
  await h.close();
});

const platform = (q: ReturnType<typeof sql>) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) => tx.execute(q));
const trialEnds = (days: number) =>
  platform(sql`
    update subscriptions set status = 'trial', trial_ends_on = current_date + ${days}::int
    where organization_id = (select organization_id from institutions where id = ${h.A.institutionId})`);

interface Result {
  valid: number;
  errors: { row: number; field?: string; message: string }[];
  flags: { row: number }[];
  enrolment: { free: boolean; trial: string; placesLeft: number | null; limit: number };
  noClass: number;
  quotes: { id: string; label: string; status: string; students: number; campus: string }[];
  created: { name: string; className: string | null; free: boolean }[];
}
interface Quote {
  id: string;
  label: string;
  status: string;
  students: number;
  campusId: string;
}
const imported = (rows: unknown[], dryRun: boolean, cookie = h.adminA, campusId?: string) =>
  h.ok<Result>(
    h.call('POST', '/student-tools/import/students', cookie, {
      rows,
      dryRun,
      ...(campusId ? { campusId } : {}),
    }),
  );
const quotesOf = () => h.ok<Quote[]>(h.call('GET', '/quotes', h.adminA));
/** Edura's approval list is every school's: only this school's quotes. */
const atEdura = async () => {
  const ours = new Set((await quotesOf()).map((q) => q.id));
  return ((await portal.listQuotes(staff)) as unknown as { id: string; students: number }[]).filter(
    (q) => ours.has(q.id),
  );
};
const waiting = () =>
  h.ok<{ campusId: string; userIds: string[] }[]>(h.call('GET', '/quotes/waiting', h.adminA));

let sessionId = '';
const sections = new Map<string, string>();
async function klass(name: string, section: string, capacity?: number): Promise<string> {
  if (!sessionId)
    sessionId = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', h.adminA, {
          name: `Year ${uniq()}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
        }),
        201,
      )
    ).id;
  if (!sections.has(section))
    sections.set(
      section,
      (
        await h.ok<{ id: string }>(
          h.call('POST', '/academics/sections', h.adminA, { name: section, sessionId }),
          201,
        )
      ).id,
    );
  return (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, {
        sectionId: sections.get(section),
        name,
        ...(capacity ? { capacity } : {}),
      }),
      201,
    )
  ).id;
}
const row = (className: string, section: string, classId?: string) => {
  const username = `imp.${uniq()}`;
  return {
    name: `Pupil ${username}`,
    username,
    place: { className, section, campus: '' },
    ...(classId ? { classId } : {}),
    guardian: { name: 'A Parent', phone: '0300 1234567' },
  };
};
const many = (n: number, make: () => unknown) => Array.from({ length: n }, make);

describe('importing students', () => {
  let pgB = '';
  let grade1A = '';

  it('refuses a row whose class or section does not exist, with the reason, and fills no class past capacity', async () => {
    await trialEnds(-1); // the trial is over: what is imported waits for payment
    pgB = await klass('PG', 'B', 10);
    grade1A = await klass('Grade 1', 'A', 40);
    const rows = [
      ...many(21, () => row('PG', 'B', pgB)),
      ...many(29, () => row('Grade 1', 'A', grade1A)),
      ...many(15, () => row('Grade 1', 'B')),
      ...many(135, () => row('Grade 2', 'A')),
    ];
    const check = await imported(rows, true);
    expect(check.valid).toBe(39);
    const count = (m: string) => check.errors.filter((e) => e.message === m).length;
    expect(count('PG · B is full (10 of 10 places used)')).toBe(11);
    expect(count("section 'B' does not exist for class 'Grade 1'")).toBe(15);
    expect(count("class 'Grade 2' section 'A' does not exist")).toBe(135);
    expect(check.errors).toHaveLength(161);
    expect(check.enrolment).toMatchObject({ free: false, trial: 'ended', placesLeft: null });
    expect(check.quotes).toEqual([]);
    expect(await quotesOf()).toEqual([]);

    const done = await imported(rows, false);
    expect(done.created).toHaveLength(39);
    expect(done.created.every((c) => c.className && !c.free)).toBe(true);
    expect(done.quotes).toMatchObject([{ status: 'submitted', students: 39 }]);
    // Visible to the school and to Edura, and nobody is left over.
    expect(await quotesOf()).toMatchObject([
      { id: done.quotes[0]?.id, status: 'submitted', students: 39 },
    ]);
    expect((await atEdura()).map((q) => [q.id, q.students])).toEqual([[done.quotes[0]?.id, 39]]);
    expect(await waiting()).toEqual([]);

    // Approval activates every one of them.
    await portal.approve(staff, done.quotes[0]?.id as string, { paymentReference: 'PAY-1' });
    const students = await h.ok<{ status: string }[]>(h.call('GET', '/people/students', h.adminA));
    expect(students.every((s) => s.status === 'active')).toBe(true);
  }, 120_000);

  it('adds a file with no class column without a class, and says how many', async () => {
    const { place: _place, ...noClass } = row('x', 'y');
    const r = await imported([noClass], true);
    expect(r).toMatchObject({ valid: 1, noClass: 1, errors: [] });
  });

  it('keeps a whole file free while the trial takes it, and orders nothing', async () => {
    await trialEnds(10);
    const check = await imported([row('Grade 1', 'A', grade1A)], true);
    // 39 students already count against the 50.
    expect(check.enrolment).toMatchObject({ free: true, trial: 'running', placesLeft: 11 });
    const done = await imported([row('Grade 1', 'A', grade1A)], false);
    expect(done.created).toMatchObject([{ free: true }]);
    expect(done.quotes).toEqual([]);
  });

  it('a file bigger than the places left is quoted whole, even while the trial runs', async () => {
    const big = await klass('Grade 3', 'A');
    const before = (await quotesOf()).length;
    const check = await imported(
      many(30, () => row('Grade 3', 'A', big)),
      true,
    );
    expect(check.enrolment).toMatchObject({ free: false, trial: 'running', placesLeft: 10 });
    const done = await imported(
      many(30, () => row('Grade 3', 'A', big)),
      false,
    );
    expect(done.created.every((c) => !c.free)).toBe(true);
    expect(done.quotes).toMatchObject([{ students: 30, status: 'submitted' }]);
    expect(await quotesOf()).toHaveLength(before + 1);
    expect((await atEdura()).some((q) => q.id === done.quotes[0]?.id)).toBe(true);
  }, 60_000);

  it('students left waiting with no quote can all be put on one', async () => {
    await trialEnds(-1);
    // Added one at a time: waiting, on no quote (as the 174 imported before this fix).
    for (let i = 0; i < 2; i++) {
      const username = `solo.${uniq()}`;
      await h.ok(
        h.call('POST', '/people/students', h.adminA, {
          name: `Solo ${username}`,
          username,
          guardian: { name: 'A Parent', phone: '0300 1234567' },
        }),
        201,
      );
    }
    expect((await waiting()).flatMap((c) => c.userIds)).toHaveLength(2);
    const made = await h.ok<{ free: number; quotes: Quote[] }>(
      h.call('POST', '/quotes/waiting', h.adminA, {}),
    );
    expect(made).toMatchObject({ free: 0, quotes: [{ students: 2, status: 'submitted' }] });
    expect(await waiting()).toEqual([]);
    expect((await atEdura()).some((q) => q.id === made.quotes[0]?.id)).toBe(true);
    // Nothing left: a second click makes nothing.
    expect(await h.ok(h.call('POST', '/quotes/waiting', h.adminA, {}))).toEqual({
      free: 0,
      quotes: [],
    });
  });

  it("someone who is not the Super Admin makes a quote that waits for the Super Admin's forward", async () => {
    const campuses = await h.ok<{ id: string }[]>(h.call('GET', '/campuses', h.adminA));
    const email = `ca-${uniq()}@example.test`;
    const made = await h.ok<{ tempPassword: string }>(
      h.call('POST', '/people/staff', h.adminA, {
        name: 'Campus Head',
        email,
        roleKey: 'campus_admin',
        campusId: campuses[0]?.id,
        details: { salaryMinor: 100000 },
      }),
      201,
    );
    const head = await h.signIn({ email }, made.tempPassword);
    const done = await imported([row('Grade 1', 'A', grade1A)], false, head);
    expect(done.quotes).toMatchObject([{ status: 'awaiting_owner', students: 1 }]);
    expect((await quotesOf()).some((q) => q.id === done.quotes[0]?.id)).toBe(true);
    expect((await atEdura()).some((q) => q.id === done.quotes[0]?.id)).toBe(false);
    await h.ok(h.call('POST', `/quotes/${done.quotes[0]?.id}/forward`, h.adminA, {}), 204);
    expect((await atEdura()).some((q) => q.id === done.quotes[0]?.id)).toBe(true);
  }, 60_000);

  it('a file for two campuses makes one quote for each', async () => {
    const main = (await h.ok<{ id: string }[]>(h.call('GET', '/campuses', h.adminA)))[0]?.id;
    const north = (
      await h.ok<{ id: string }>(
        h.call('POST', '/campuses', h.adminA, { name: 'North Campus', code: 'north' }),
        201,
      )
    ).id;
    // Academic years belong to a campus: the new one needs its own.
    const year = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', h.adminA, {
          name: `North ${uniq()}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          campusId: north,
        }),
        201,
      )
    ).id;
    const section = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', h.adminA, {
          name: 'A',
          sessionId: year,
          campusId: north,
        }),
        201,
      )
    ).id;
    const northClass = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: section,
          name: 'Grade 5',
          campusId: north,
        }),
        201,
      )
    ).id;
    // The Super Admin at organization level: every campus at once.
    const scoped = await h.call('POST', '/auth/scope', h.adminA, { campusId: null });
    expect(scoped.statusCode, scoped.body).toBe(200);
    const fresh = scoped.cookies.find((c) => c.name === 'edura_session')?.value;
    const org = fresh ? `edura_session=${fresh}` : h.adminA;
    const done = await imported(
      [
        row('Grade 1', 'A', grade1A),
        row('Grade 5', 'A', northClass),
        row('Grade 5', 'A', northClass),
      ],
      false,
      org,
    );
    expect(done.errors).toEqual([]);
    expect(done.quotes.map((q) => [q.campus, q.students]).sort()).toEqual(
      [
        ['North Campus', 2],
        [expect.any(String), 1],
      ].sort(),
    );
    const all = await h.ok<Quote[]>(h.call('GET', '/quotes', org));
    for (const q of done.quotes)
      expect(all.find((x) => x.id === q.id)).toMatchObject({
        campusId: q.campus === 'North Campus' ? north : main,
        students: q.students,
      });
  }, 60_000);
});

describe('at organization level, during the free trial', () => {
  it('enrols a two-campus file free, each student in their class', async () => {
    const make = async (campusId: string | undefined, name: string) => {
      const at = campusId ? { campusId } : {};
      const year = (
        await h.ok<{ id: string }>(
          h.call('POST', '/academics/sessions', h.adminB, {
            name: `${name} ${uniq()}`,
            startsOn: '2026-04-01',
            endsOn: '2027-03-31',
            ...at,
          }),
          201,
        )
      ).id;
      const section = (
        await h.ok<{ id: string }>(
          h.call('POST', '/academics/sections', h.adminB, { name: 'A', sessionId: year, ...at }),
          201,
        )
      ).id;
      return (
        await h.ok<{ id: string }>(
          h.call('POST', '/academics/classes', h.adminB, { sectionId: section, name, ...at }),
          201,
        )
      ).id;
    };
    const first = await make(undefined, 'Grade 1');
    const south = (
      await h.ok<{ id: string }>(
        h.call('POST', '/campuses', h.adminB, { name: 'South Campus', code: 'south' }),
        201,
      )
    ).id;
    const scoped = await h.call('POST', '/auth/scope', h.adminB, { campusId: null });
    expect(scoped.statusCode, scoped.body).toBe(200);
    const fresh = scoped.cookies.find((c) => c.name === 'edura_session')?.value;
    const org = fresh ? `edura_session=${fresh}` : h.adminB;
    const year = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', org, {
          name: `South ${uniq()}`,
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          campusId: south,
        }),
        201,
      )
    ).id;
    const section = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', org, { name: 'A', sessionId: year, campusId: south }),
        201,
      )
    ).id;
    const second = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', org, {
          sectionId: section,
          name: 'Grade 2',
          campusId: south,
        }),
        201,
      )
    ).id;
    await platform(sql`
      update subscriptions set status = 'trial', trial_ends_on = current_date + 10
      where organization_id = (select organization_id from institutions where id = ${h.B.institutionId})`);
    const done = await imported(
      [row('Grade 1', 'A', first), row('Grade 2', 'A', second)],
      false,
      org,
    );
    expect(done.errors).toEqual([]);
    expect(done.quotes).toEqual([]);
    expect(done.created.map((c) => [c.className, c.free])).toEqual([
      ['Grade 1', true],
      ['Grade 2', true],
    ]);
  }, 60_000);
});
