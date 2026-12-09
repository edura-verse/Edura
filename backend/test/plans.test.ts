import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PortalService } from '../src/modules/portal/application/portal.service.js';
import { perStudentMinor, todayPk } from '../src/modules/quotes/application/pricing.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { PASSWORD, seedTenant, TEST_ENCRYPTION_KEY } from './fixtures.js';
import { harness, uniq } from './harness.js';

// Pricing plans (owner decisions 2026-11-23, 2026-11-26): Basic / Standard / Enterprise, campus
// limits 1 / 2 / unlimited, students 180 / 450 / unlimited, teachers 15 / 35 / 150, plus the Free
// plan of 2026-12-08 (1 campus, 50 students, 5 teachers, PKR 0). Upgrades are
// requests Edura approves in the portal; downgrades are immediate. Paid features refused by the API.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let portal: PortalService;
const staff = { id: 'x', email: 'ops@edura.test', name: 'Ops' };
const few = { students: 10, teachers: 2 };
const plan = (key: string, headcount = few, cookie = h.adminA) =>
  h.call('POST', '/billing/plan', cookie, { planKey: key, ...headcount });
/** Ask for a bigger plan and have Edura approve it (payment verified). */
async function upgrade(key: string) {
  expect((await plan(key)).json()).toMatchObject({ requested: key });
  await portal.approvePlan(staff, h.A.institutionId, {
    planKey: key,
    paymentReference: 'TEST-REF',
  });
}
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, fn) as Promise<T>;

/** Pads a school with `n` placeholder members holding `role` (faster than n real sign-ups). */
const fill = (institutionId: string, role: 'student' | 'teacher', n: number) =>
  asPlatform(async (tx) => {
    await tx.execute(sql`
      with u as (insert into users (display_name) select 'Filler ' || g from generate_series(1, ${n}) g returning id),
      m as (insert into memberships (institution_id, user_id, status) select ${institutionId}, id, 'active' from u returning id)
      insert into membership_roles (institution_id, membership_id, role_id)
      select ${institutionId}, m.id, r.id from m join roles r on r.institution_id = ${institutionId} and r.key = ${role}`);
  });

async function signUp(
  planKey: string,
  headcount: { students: number; teachers: number },
  ip?: string, // its own address, so it does not count against the other tests' sign-up limit
) {
  const slug = `plan-${uniq()}`;
  const r = await h.app.inject({
    ...(ip ? { remoteAddress: ip } : {}),
    method: 'POST',
    url: '/v1/signup',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: {
      organizationName: 'Plan Test School',
      type: 'school',
      schoolCode: slug,
      address: '1 Test Road',
      city: 'Lahore',
      phone: '0300 1234567',
      contactEmail: 'office@school.test',
      adminName: 'Plan Admin',
      email: `${slug}@example.test`,
      password: 'a long enough password',
      planKey,
      ...headcount,
    },
  });
  const cookie = `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`;
  return { r, cookie, slug };
}

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
  portal = new PortalService(h.db, new SecretBox(TEST_ENCRYPTION_KEY), { send: async () => {} });
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('pricing plans', () => {
  it('lists the four plans publicly, cheapest first, with prices and campus limits', async () => {
    const r = await h.app.inject({ method: 'GET', url: '/v1/billing/plans' });
    expect(r.statusCode).toBe(200);
    expect(
      (r.json() as Record<string, unknown>[]).map((p) => [
        p.key,
        p.enrollmentMinor,
        p.monthlyMinor,
        p.maxCampuses,
        p.maxStudents,
        p.maxTeachers,
      ]),
    ).toEqual([
      ['free', 0, 0, 1, 50, 5],
      ['basic', 2000, 3000, 1, 180, 15],
      ['standard', 2000, 4000, 2, 450, 35],
      ['enterprise', 2500, 5000, null, null, 150],
    ]);
  });

  it('Basic refuses paid features and a second campus; the session shows the plan', async () => {
    expect((await plan('basic')).statusCode).toBe(201);
    const me = (await h.call('GET', '/auth/me', h.adminA)).json() as { plan: { key: string } };
    expect(me.plan.key).toBe('basic');
    const lib = await h.call('GET', '/library/books', h.adminA);
    expect([lib.statusCode, code(lib)]).toEqual([403, 'PLAN_FEATURE_NOT_INCLUDED']);
    const gradebook = await h.call('GET', '/results/gradebook', h.adminA);
    expect(code(gradebook)).toBe('PLAN_FEATURE_NOT_INCLUDED');
    const c = await h.call('POST', '/campuses', h.adminA, { name: 'North', code: `n-${uniq()}` });
    expect([c.statusCode, code(c)]).toEqual([409, 'PLAN_CAMPUS_LIMIT']);
    // Other schools are untouched (B is on Enterprise until the last test).
    expect((await h.call('GET', '/library/books', h.adminB)).statusCode).toBe(200);
  });

  it('an upgrade is only a request: nothing opens until Edura approves it', async () => {
    const r = await plan('standard');
    expect([r.statusCode, r.json()]).toEqual([201, { plan: 'basic', requested: 'standard' }]);
    expect(code(await h.call('GET', '/library/books', h.adminA))).toBe('PLAN_FEATURE_NOT_INCLUDED');
    const me = (await h.call('GET', '/auth/me', h.adminA)).json() as { plan: { key: string } };
    expect(me.plan.key).toBe('basic');
    const b = (await h.call('GET', '/billing', h.adminA)).json() as { request: unknown };
    expect(b.request).toEqual({ plan: 'standard', headcount: few });
    const waiting = await portal.planRequests(staff);
    expect(waiting.find((w) => w.institutionId === h.A.institutionId)).toMatchObject({
      from: 'Basic',
      to: 'Standard',
      headcount: few,
    });

    // Withdrawn, then declined: still Basic, the reason is in the history.
    expect((await h.call('DELETE', '/billing/plan/request', h.adminA)).statusCode).toBe(204);
    expect(
      ((await h.call('GET', '/billing', h.adminA)).json() as { request: unknown }).request,
    ).toBe(null);
    await plan('enterprise');
    await portal.declinePlan(staff, h.A.institutionId, 'payment not received');
    await expect(
      portal.approvePlan(staff, h.A.institutionId, {
        planKey: 'enterprise',
        paymentReference: 'late',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });

    // Edura reviewed a Standard request, then the school swapped it for Enterprise: not approved.
    await plan('standard');
    await plan('enterprise');
    await expect(
      portal.approvePlan(staff, h.A.institutionId, { planKey: 'standard', paymentReference: 'R' }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await h.call('DELETE', '/billing/plan/request', h.adminA);
    expect(
      ((await h.call('GET', '/auth/me', h.adminA)).json() as { plan: { key: string } }).plan.key,
    ).toBe('basic');
  });

  it('the headcount given must fit the plan picked', async () => {
    const r = await plan('basic', { students: 181, teachers: 2 });
    expect([r.statusCode, code(r)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
    expect(code(await plan('standard', { students: 300, teachers: 36 }))).toBe(
      'PLAN_TEACHER_LIMIT',
    );
    expect((await plan('standard', { students: 1, teachers: 1 } as never)).statusCode).toBe(201);
    expect(
      (await h.call('POST', '/billing/plan', h.adminA, { planKey: 'standard' })).statusCode,
    ).toBe(400);
    await h.call('DELETE', '/billing/plan/request', h.adminA);
  });

  it('Standard (approved) opens its features and prices new quotes at PKR 20 + 40', async () => {
    await upgrade('standard');
    expect((await h.call('GET', '/library/books', h.adminA)).statusCode).toBe(200);
    const u = `kid.${uniq()}`;
    const q = await h.call('POST', '/quotes', h.adminA, {
      students: [
        {
          name: `Kid ${u}`,
          username: u,
          guardian: { name: 'Parent Name', email: `${u}@example.test`, phone: '0300 1234567' },
        },
      ],
    });
    expect(q.statusCode).toBe(201);
    const got = (
      await h.call('GET', `/quotes/${(q.json() as { id: string }).id}`, h.adminA)
    ).json() as { perStudentMinor: number };
    expect(got.perStudentMinor).toBe(perStudentMinor(2000, 4000, todayPk()));
  });

  it('enforces campus limits on create, restore and downgrade; nothing is deleted', async () => {
    const north = await h.call('POST', '/campuses', h.adminA, {
      name: 'North',
      code: `n-${uniq()}`,
    });
    expect(north.statusCode).toBe(201);
    const third = await h.call('POST', '/campuses', h.adminA, {
      name: 'East',
      code: `e-${uniq()}`,
    });
    expect(code(third)).toBe('PLAN_CAMPUS_LIMIT');

    const down = await plan('basic');
    expect([down.statusCode, code(down)]).toEqual([409, 'PLAN_CAMPUS_LIMIT']);
    const id = (north.json() as { id: string }).id;
    expect((await h.call('POST', `/campuses/${id}/archive`, h.adminA)).statusCode).toBe(204);
    expect((await plan('basic')).statusCode).toBe(201);
    const restore = await h.call('POST', `/campuses/${id}/restore`, h.adminA);
    expect(code(restore)).toBe('PLAN_CAMPUS_LIMIT');

    await upgrade('enterprise');
    expect((await h.call('POST', `/campuses/${id}/restore`, h.adminA)).statusCode).toBe(204);
    const events = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ detail: { from: string; to: string } }>(
          sql`select detail from subscription_events where institution_id = ${h.A.institutionId} and event = 'plan_changed' order by at`,
        ),
      )
    ).rows.map((r) => `${r.detail.from}>${r.detail.to}`);
    expect(events).toEqual([
      'enterprise>basic',
      'basic>standard',
      'standard>basic',
      'basic>enterprise',
    ]);
  });

  it('sign-up starts a 14-day Basic trial; a bigger plan picked there waits for Edura', async () => {
    const { r, cookie } = await signUp('standard', { students: 300, teachers: 20 });
    expect(r.statusCode).toBe(201);
    const me = (await h.call('GET', '/auth/me', cookie)).json() as {
      institutionId: string;
      plan: { key: string; trial: boolean };
    };
    // The session says "trial" so the web app shows no ads until the trial ends.
    expect(me.plan).toMatchObject({ key: 'basic', trial: true });
    const [s] = await asPlatform<{ status: string; days: number; plan: string }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select status, trial_ends_on - current_date as days, p.key as plan from subscriptions s
              join plans p on p.id = s.requested_plan_id where institution_id = ${me.institutionId}`,
          )
        ).rows,
    );
    expect(s).toEqual({ status: 'trial', days: 14, plan: 'standard' });

    // Too many for the plan picked: refused before any organization is created.
    const big = await signUp('basic', { students: 200, teachers: 5 });
    expect([big.r.statusCode, code(big.r)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
    const none = await asPlatform<unknown[]>(
      async (tx) =>
        (await tx.execute(sql`select 1 from institutions where slug = ${big.slug}`)).rows,
    );
    expect(none).toEqual([]);
  });

  it('registration keeps the address, city, phone and email, and lists it in the portal', async () => {
    const { r, slug } = await signUp('standard', { students: 300, teachers: 20 }, '198.51.100.7');
    expect(r.statusCode).toBe(201);
    // The school's settings start with what was given at registration (phone stored as +92...).
    const [settings] = await asPlatform<Record<string, unknown>[]>(
      async (tx) =>
        (
          await tx.execute(sql`select st.address, st.city, st.phone, st.email
            from institution_settings st join institutions i on i.id = st.institution_id
            where i.slug = ${slug}`)
        ).rows,
    );
    expect(settings).toEqual({
      address: '1 Test Road',
      city: 'Lahore',
      phone: '+923001234567',
      email: 'office@school.test',
    });
    // Edura's portal: one row per organization, with the plan picked and who registered it.
    const rows = await portal.registrations(staff);
    expect(rows.find((x) => x.schoolCode === slug)).toMatchObject({
      name: 'Plan Test School',
      type: 'school',
      plan: 'Basic',
      planPicked: 'standard',
      city: 'Lahore',
      address: '1 Test Road',
      phone: '+923001234567',
      email: 'office@school.test',
      students: 300,
      teachers: 20,
      ownerName: 'Plan Admin',
      ownerEmail: `${slug}@example.test`,
    });

    // Each of the new details is required: missing one creates nothing.
    for (const missing of ['address', 'city', 'phone', 'contactEmail']) {
      const bad = `plan-${uniq()}`;
      const payload: Record<string, unknown> = {
        organizationName: 'Missing Field School',
        type: 'school',
        schoolCode: bad,
        address: '1 Test Road',
        city: 'Lahore',
        phone: '0300 1234567',
        contactEmail: 'office@school.test',
        adminName: 'Plan Admin',
        email: `${bad}@example.test`,
        password: 'a long enough password',
        planKey: 'basic',
        ...few,
      };
      delete payload[missing];
      const res = await h.app.inject({
        method: 'POST',
        url: '/v1/signup',
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        payload,
      });
      expect([missing, res.statusCode]).toEqual([missing, 400]);
    }
  });

  it('caps students and teachers on every way in, and blocks a downgrade that would not fit', async () => {
    // School B (signed-up admins must set up two-step verification first, the fixture has it).
    const cookie = h.adminB;
    const inst = h.B.institutionId;
    expect((await plan('basic', few, cookie)).statusCode).toBe(201);
    const usage = (
      (await h.call('GET', '/billing', cookie)).json() as {
        usage: { students: number; teachers: number };
      }
    ).usage;
    await fill(inst, 'student', 180 - usage.students);
    await fill(inst, 'teacher', 15 - usage.teachers);
    const u = `kid.${uniq()}`;
    const kid = await h.call('POST', '/people/students', cookie, {
      name: `Kid ${u}`,
      username: u,
      guardian: { name: 'Parent Name', email: `${u}@example.test`, phone: '0300 1234567' },
    });
    expect([kid.statusCode, code(kid)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
    const t = await h.call('POST', '/people/teachers', cookie, {
      name: 'One Too Many',
      email: `t-${uniq()}@example.test`,
      details: { salaryMinor: 100000 },
    });
    expect([t.statusCode, code(t)]).toEqual([409, 'PLAN_TEACHER_LIMIT']);

    // On Standard there is room; going back to Basic is refused while over its limits.
    await plan('standard', { students: 200, teachers: 16 }, cookie);
    await portal.approvePlan(staff, inst, { planKey: 'standard', paymentReference: 'REF' });
    const kid2 = await h.call('POST', '/people/students', cookie, {
      name: `Kid ${u}`,
      username: u,
      guardian: { name: 'Parent Name', email: `${u}@example.test`, phone: '0300 1234567' },
    });
    expect(kid2.statusCode).toBe(201);
    const down = await plan('basic', { students: 100, teachers: 10 }, cookie);
    expect([down.statusCode, code(down)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
  });
});

describe('free plan', () => {
  it('signs up on Free with no trial and no end date', async () => {
    const { r, cookie } = await signUp('free', few);
    expect(r.statusCode).toBe(201);
    const me = (await h.call('GET', '/auth/me', cookie)).json() as {
      institutionId: string;
      plan: { key: string; trial: boolean };
    };
    // Not a trial, so the web app shows its ads (as on Basic) and no trial band.
    expect(me.plan).toMatchObject({ key: 'free', trial: false });
    const [s] = await asPlatform<
      { status: string; trial_ends_on: string | null; req: string | null }[]
    >(
      async (tx) =>
        (
          await tx.execute(
            sql`select status, trial_ends_on::text, requested_plan_id::text as req from subscriptions
              where institution_id = ${me.institutionId}`,
          )
        ).rows,
    );
    expect(s).toEqual({ status: 'active', trial_ends_on: null, req: null });
  });

  it('refuses sign-up on Free with more than 50 students or 5 teachers', async () => {
    const students = await signUp('free', { students: 51, teachers: 2 });
    expect([students.r.statusCode, code(students.r)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
    const teachers = await signUp('free', { students: 10, teachers: 6 });
    expect([teachers.r.statusCode, code(teachers.r)]).toEqual([409, 'PLAN_TEACHER_LIMIT']);
  });

  /** A school on Free, its owner's cookie, and the headroom helpers the cap tests share. */
  async function freeSchool() {
    const t = await seedTenant(h.db, 'freecap', { plan: 'free' });
    const cookie = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    const add = () => {
      const u = `kid.${uniq()}`;
      return h.call('POST', '/people/students', cookie, {
        name: `Kid ${u}`,
        username: u,
        guardian: { name: 'Parent Name', email: `${u}@example.test`, phone: '0300 1234567' },
      });
    };
    return { t, cookie, add };
  }

  it('takes the 50th student by add and refuses the 51st', async () => {
    const { t, cookie, add } = await freeSchool();
    await fill(t.institutionId, 'student', 49);
    expect((await add()).statusCode).toBe(201);
    const over = await add();
    expect([over.statusCode, code(over)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
    expect(
      ((await h.call('GET', '/auth/me', cookie)).json() as { plan: { key: string } }).plan.key,
    ).toBe('free');
  });

  it('refuses restoring a student once the school holds 50', async () => {
    const { t, cookie } = await freeSchool();
    await fill(t.institutionId, 'student', 48);
    const kid = await h.student(cookie);
    expect((await h.call('POST', `/people/student/${kid.userId}/archive`, cookie)).statusCode).toBe(
      200,
    );
    await fill(t.institutionId, 'student', 2); // back to 50 without the archived student
    const r = await h.call('POST', `/people/student/${kid.userId}/restore`, cookie);
    expect([r.statusCode, code(r)]).toEqual([409, 'PLAN_STUDENT_LIMIT']);
  });

  it('an import takes up to the 50th student and refuses the rest of the rows', async () => {
    const { t, cookie } = await freeSchool();
    await fill(t.institutionId, 'student', 49);
    const row = (username: string) => ({
      name: `Imported ${username}`,
      username,
      guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
    });
    const r = await h.ok<{ created: unknown[]; errors: { row: number; message: string }[] }>(
      h.call('POST', '/student-tools/import/students', cookie, {
        campusId: t.campusId,
        dryRun: false,
        rows: [row(`imp.${uniq()}`), row(`imp.${uniq()}`)],
      }),
    );
    expect(r.created).toHaveLength(1);
    expect(r.errors.map((e) => e.message)).toEqual(['PLAN_STUDENT_LIMIT']);
  });

  it('Free to Basic is a request that Edura approves; the school stays active', async () => {
    const { t, cookie } = await freeSchool();
    expect((await plan('basic', few, cookie)).json()).toMatchObject({ requested: 'basic' });
    await portal.approvePlan(staff, t.institutionId, { planKey: 'basic', paymentReference: 'R' });
    const up = await h.ok<{ plan: { key: string }; status: string }>(
      h.call('GET', '/billing', cookie),
    );
    expect([up.plan.key, up.status]).toEqual(['basic', 'active']);
  });

  it('moving from a Basic trial down to Free ends the trial', async () => {
    const t = await seedTenant(h.db, 'tofree', { plan: 'basic' });
    const cookie = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    const before = await h.ok<{ status: string; trialEndsOn: string | null }>(
      h.call('GET', '/billing', cookie),
    );
    expect(before.status).toBe('trial');
    expect((await plan('free', few, cookie)).json()).toMatchObject({ plan: 'free' });
    const after = await h.ok<{
      plan: { key: string; trial: boolean };
      status: string;
      trialEndsOn: null;
    }>(h.call('GET', '/billing', cookie));
    expect(after.plan).toMatchObject({ key: 'free', trial: false });
    expect([after.status, after.trialEndsOn]).toEqual(['active', null]);
  });

  it('moving down to Free leaves a past_due school past_due', async () => {
    const t = await seedTenant(h.db, 'pastdue', { plan: 'standard' });
    const cookie = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    await asPlatform((tx) =>
      tx.execute(
        sql`update subscriptions set status = 'past_due' where institution_id = ${t.institutionId}`,
      ),
    );
    expect((await plan('free', few, cookie)).json()).toMatchObject({ plan: 'free' });
    const after = await h.ok<{ status: string }>(h.call('GET', '/billing', cookie));
    expect(after.status).toBe('past_due');
  });
});
