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
  it('lists the three plans publicly, cheapest first, with prices and campus limits (no Free)', async () => {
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
    expect(b.request).toMatchObject({ plan: 'standard', headcount: few });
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
    // Only one of the two counts is not enough.
    expect(
      (await h.call('POST', '/billing/plan', h.adminA, { planKey: 'standard', students: 5 }))
        .statusCode,
    ).toBe(400);
    await h.call('DELETE', '/billing/plan/request', h.adminA);
  });

  it("with no counts given, Edura reads the school's own and files the request", async () => {
    const own = (
      (await h.call('GET', '/billing', h.adminA)).json() as {
        usage: { students: number; teachers: number };
      }
    ).usage;
    const r = await h.call('POST', '/billing/plan', h.adminA, { planKey: 'standard' });
    expect([r.statusCode, r.json()]).toEqual([201, { plan: 'basic', requested: 'standard' }]);
    const b = (await h.call('GET', '/billing', h.adminA)).json() as { request: unknown };
    expect(b.request).toMatchObject({
      plan: 'standard',
      headcount: { students: own.students, teachers: own.teachers },
    });
    await h.call('DELETE', '/billing/plan/request', h.adminA);
  });

  it('a waiting upgrade shows the owner how to pay Edura, and nothing when none waits', async () => {
    await asPlatform((tx) =>
      tx.execute(sql`
        insert into platform_settings (id, payment_contact, payment_instructions, payment_qr)
        values (1, '0300 1234567', 'Use your school name as the reference', 'data:image/png;base64,AAAA')
        on conflict (id) do update set payment_contact = excluded.payment_contact,
          payment_instructions = excluded.payment_instructions, payment_qr = excluded.payment_qr`),
    );
    type Overview = {
      payment: { contact: string; instructions: string; qr: string } | null;
      request: { estimatedMonthlyMinor: number } | null;
    };
    const view = async () => (await h.call('GET', '/billing', h.adminA)).json() as Overview;
    expect((await view()).payment).toBe(null);
    await h.call('POST', '/billing/plan', h.adminA, { planKey: 'standard' });
    const waiting = await view();
    expect(waiting.payment).toEqual({
      contact: '0300 1234567',
      instructions: 'Use your school name as the reference',
      qr: 'data:image/png;base64,AAAA',
    });
    expect(waiting.request?.estimatedMonthlyMinor).toBeGreaterThanOrEqual(0);
    await h.call('DELETE', '/billing/plan/request', h.adminA);
    expect((await view()).payment).toBe(null);
  });

  it("an upgrade request has its own Q-number in Quotes, follows Edura's decision and goes when withdrawn", async () => {
    type Q = {
      id: string;
      label: string;
      kind: string;
      status: string;
      totalMinor: number;
      plan: { to: string } | null;
    };
    const quotes = async () => (await h.call('GET', '/quotes', h.adminA)).json() as Q[];
    const before = new Set((await quotes()).map((x) => x.id));
    const upgrades = async () =>
      (await quotes()).filter((q) => q.kind === 'plan_upgrade' && !before.has(q.id));
    expect(await upgrades()).toEqual([]);
    await plan('standard');
    const [q] = await upgrades();
    expect(q).toMatchObject({
      kind: 'plan_upgrade',
      status: 'submitted',
      plan: { to: 'Standard' },
    });
    expect(q?.label).toMatch(/^Q-\d+$/);
    // The Billing page names the same code, and asking for another plan keeps it.
    const b = (await h.call('GET', '/billing', h.adminA)).json() as {
      request: { quote: { label: string } | null };
    };
    expect(b.request.quote?.label).toBe(q?.label);
    await plan('enterprise');
    expect(await upgrades()).toHaveLength(1);
    expect((await upgrades())[0]).toMatchObject({ label: q?.label, plan: { to: 'Enterprise' } });
    // It is not a student quote: nothing can be added to or removed from it as one.
    expect((await h.call('DELETE', `/quotes/${q?.id}`, h.adminA)).statusCode).toBe(404);
    expect(
      (await h.call('POST', `/quotes/${q?.id}/return`, h.adminA, { reason: 'no' })).statusCode,
    ).toBe(404);
    // Withdrawn: the code goes with the request.
    await h.call('DELETE', '/billing/plan/request', h.adminA);
    expect(await upgrades()).toEqual([]);
    // Declined by Edura: the code stays, Returned with the reason.
    await plan('standard');
    await portal.declinePlan(staff, h.A.institutionId, 'Payment not received');
    expect(await upgrades()).toMatchObject([{ status: 'returned' }]);
  });

  it('Standard (approved) opens its features and prices new quotes at PKR 20 + 40', async () => {
    await upgrade('standard');
    // Edura approving the upgrade also approves its code, with the payment reference.
    const codes = (await h.call('GET', '/quotes', h.adminA)).json() as {
      kind: string;
      status: string;
      paymentReference: string | null;
    }[];
    expect(
      codes.filter((x) => x.kind === 'plan_upgrade' && x.paymentReference === 'TEST-REF'),
    ).toMatchObject([{ status: 'approved' }]);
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

  it('sign-up starts a 14-day free trial of the plan picked, with no request to Edura', async () => {
    const { r, cookie } = await signUp('standard', { students: 300, teachers: 20 });
    expect(r.statusCode).toBe(201);
    const me = (await h.call('GET', '/auth/me', cookie)).json() as {
      institutionId: string;
      plan: { key: string; trial: boolean };
    };
    // The session says "trial" so the web app shows no ads until the trial ends.
    expect(me.plan).toMatchObject({ key: 'standard', trial: true });
    const [s] = await asPlatform<{ status: string; days: number; plan: string; asked: unknown }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select status, trial_ends_on - current_date as days, p.key as plan,
                requested_plan_id as asked from subscriptions s
              join plans p on p.id = s.plan_id where institution_id = ${me.institutionId}`,
          )
        ).rows,
    );
    expect(s).toEqual({ status: 'trial', days: 14, plan: 'standard', asked: null });

    // There is no Free plan: neither sign-up nor a plan change takes it (owner 2026-12-09).
    const free = await signUp('free', few, '198.51.100.8');
    expect([free.r.statusCode, code(free.r)]).toEqual([400, 'VALIDATION_FAILED']);
    expect((await plan('free')).statusCode).toBe(404);

    // More than the plan picked holds: still allowed (owner 2026-12-16); its limits apply when
    // people are added (see "caps students and teachers on every way in").
    const big = await signUp('basic', { students: 200, teachers: 20 }, '198.51.100.9');
    expect(big.r.statusCode).toBe(201);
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
      plan: 'Standard',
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
