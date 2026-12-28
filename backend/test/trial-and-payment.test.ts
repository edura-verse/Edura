import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TRIAL_FREE_STUDENTS } from '../src/modules/billing/application/billing.service.js';
import { PortalService } from '../src/modules/portal/application/portal.service.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { PASSWORD, TEST_ENCRYPTION_KEY } from './fixtures.js';
import { harness, uniq } from './harness.js';

// QA round 1, issues 07 and 08: during the free trial up to 50 students are enrolled with no quote;
// after it the owner is asked to pay for them; a quote's proof of payment is uploaded to it.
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
/** `n` placeholder students, so the cap can be reached without n real sign-ups. */
const fill = (n: number) =>
  platform(sql`
    with u as (insert into users (display_name) select 'Filler ' || g from generate_series(1, ${n}::int) g returning id),
    m as (insert into memberships (institution_id, user_id, status) select ${h.A.institutionId}, id, 'active' from u returning id)
    insert into membership_roles (institution_id, membership_id, role_id)
    select ${h.A.institutionId}, m.id, r.id from m join roles r on r.institution_id = ${h.A.institutionId} and r.key = 'student'`);
const unfill = () =>
  platform(
    sql`delete from memberships where user_id in (select id from users where display_name like 'Filler %')`,
  );

const form = () => {
  const username = `kid.${uniq()}`;
  return {
    name: `Kid ${username}`,
    username,
    guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
  };
};
interface Posted {
  id: string | null;
  free: boolean;
  students: { username: string; tempPassword: string }[];
}
const order = (n: number) =>
  h.ok<Posted>(
    h.call('POST', '/quotes', h.adminA, { students: Array.from({ length: n }, form) }),
    201,
  );
const students = () =>
  h.ok<{ userId: string; username: string; status: string; quote: unknown }[]>(
    h.call('GET', '/people/students', h.adminA),
  );
const left = async () =>
  (await h.ok<{ left: number | null }>(h.call('GET', '/quotes/trial', h.adminA))).left;
const owed = () =>
  h.ok<{ campusId: string; userIds: string[] }[]>(h.call('GET', '/quotes/trial-owed', h.adminA));
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;

describe('free trial enrolment', () => {
  it('enrols without a quote, and the student signs in at once', async () => {
    await trialEnds(10);
    expect(await left()).toBe(TRIAL_FREE_STUDENTS);
    const r = await order(1);
    expect(r).toMatchObject({ free: true, id: null });
    const [made] = r.students;
    const signedIn = await h.login({
      school: h.A.slug,
      username: made?.username,
      password: made?.tempPassword,
    });
    expect(signedIn.res.statusCode).toBe(200);
    expect((await students()).find((s) => s.username === made?.username)?.status).toBe('active');
    expect(await h.ok<unknown[]>(h.call('GET', '/quotes', h.adminA))).toEqual([]);
    expect(await left()).toBe(TRIAL_FREE_STUDENTS - 1);
    // Nothing is owed while the trial runs.
    expect(await owed()).toEqual([]);
  });

  it('takes exactly the places left; one more is a quote that waits for payment', async () => {
    await fill(TRIAL_FREE_STUDENTS - 3); // 1 real + 47 fillers: 2 places left
    expect(await left()).toBe(2);
    expect((await order(2)).free).toBe(true);
    expect(await left()).toBe(0);
    const paid = await order(1);
    expect(paid.free).toBe(false);
    expect(paid.id).toBeTruthy();
    expect((await students()).filter((s) => s.status === 'pending_payment')).toHaveLength(1);

    // Over the cap: the quote cannot be taken free until there is room again.
    const refused = await h.call('POST', `/quotes/${paid.id}/free`, h.adminA, {});
    expect([refused.statusCode, code(refused)]).toEqual([409, 'TRIAL_NOT_AVAILABLE']);
    await unfill();
    expect(
      await h.ok<{ trialFree: boolean }>(h.call('GET', `/quotes/${paid.id}`, h.adminA)),
    ).toMatchObject({ trialFree: true });
    expect((await h.call('POST', `/quotes/${paid.id}/free`, h.adminA, {})).statusCode).toBe(204);
    expect((await h.call('GET', `/quotes/${paid.id}`, h.adminA)).statusCode).toBe(404);
    expect((await students()).every((s) => s.status === 'active')).toBe(true);
  });

  it('an imported list is free too when all of it fits', async () => {
    const r = await h.ok<{ created: { free: boolean }[] }>(
      h.call('POST', '/student-tools/import/students', h.adminA, {
        dryRun: false,
        rows: [{ name: 'Import One', username: `imp.${uniq()}` }],
      }),
    );
    expect(r.created.map((c) => c.free)).toEqual([true]);
  });

  it('after the trial new students wait, and the free ones are owed until put on a quote', async () => {
    await trialEnds(-1);
    expect(await left()).toBeNull();
    expect((await order(1)).free).toBe(false);
    const list = await owed();
    const ids = list.flatMap((c) => c.userIds);
    expect(ids).toHaveLength(5); // 1 + 2 + the quote taken free + the import
    // They keep signing in.
    expect(
      (await students()).filter((s) => ids.includes(s.userId) && s.status === 'active'),
    ).toHaveLength(5);

    const q = await h.ok<Posted>(
      h.call('POST', '/quotes', h.adminA, { existing: ids, campusId: list[0]?.campusId }),
      201,
    );
    expect(q.free).toBe(false);
    expect(await owed()).toEqual([]);
    // Deleting the quote must not delete students who are already in school.
    expect((await h.call('DELETE', `/quotes/${q.id}`, h.adminA)).statusCode).toBe(204);
    expect((await owed()).flatMap((c) => c.userIds).sort()).toEqual([...ids].sort());
    expect((await students()).filter((s) => ids.includes(s.userId))).toHaveLength(5);
  });
});

describe('proof of payment', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const put = (id: string, cookie: string, payload: Buffer) =>
    h.app.inject({
      method: 'PUT',
      url: `/v1/quotes/${id}/proof`,
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload,
    });

  it('takes a PNG or PDF up to 2 MB, only for this organization', async () => {
    const q = await order(1); // the trial is over, so this is a quote
    const id = q.id as string;
    const text = await put(id, h.adminA, Buffer.from('not a picture'));
    expect(code(text)).toBe('UNSUPPORTED_MEDIA_TYPE');
    const big = await put(id, h.adminA, Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]));
    expect(code(big)).toBe('PAYLOAD_TOO_LARGE');
    expect((await put(id, h.adminB, PNG)).statusCode).toBe(404);
    expect((await put(id, h.adminA, PNG)).statusCode).toBe(204);

    const got = await h.call('GET', `/quotes/${id}/proof`, h.adminA);
    expect([got.statusCode, got.headers['content-type']]).toEqual([200, 'image/png']);
    expect(got.rawPayload).toEqual(PNG);
    expect((await h.call('GET', `/quotes/${id}/proof`, h.adminB)).statusCode).toBe(404);
    expect(
      await h.ok<{ proofAt: string | null }>(h.call('GET', `/quotes/${id}`, h.adminA)),
    ).toMatchObject({ proofAt: expect.any(String) });
  });
});

describe('the class on a quote', () => {
  it('shows for a student already studying, to the school and to Edura', async () => {
    const made = async (url: string, body: unknown) =>
      (await h.ok<{ id: string }>(h.call('POST', url, h.adminA, body as object), 201)).id;
    const year = new Date().getUTCFullYear();
    const sessionId = await made('/academics/sessions', {
      name: `S-${uniq()}`,
      startsOn: `${year - 1}-01-01`,
      endsOn: `${year + 1}-12-31`,
      isCurrent: true,
    });
    const sectionId = await made('/academics/sections', { name: 'Primary', sessionId });
    const classId = await made('/academics/classes', { sectionId, name: 'Grade 4' });
    await trialEnds(10);
    const placed = { ...form(), placement: { classId, rollNo: '7' } };
    expect(
      (await h.ok<Posted>(h.call('POST', '/quotes', h.adminA, { students: [placed] }), 201)).free,
    ).toBe(true);
    await trialEnds(-1);
    const me = (await students()).find((x) => x.username === placed.username);
    const q = await h.ok<Posted>(
      h.call('POST', '/quotes', h.adminA, { existing: [me?.userId], campusId: h.A.campusId }),
      201,
    );
    type Lines = { lines: { className: string | null; rollNo: string | null }[] };
    const want = [expect.objectContaining({ className: 'Grade 4 · Primary', rollNo: '7' })];
    expect((await h.ok<Lines>(h.call('GET', `/quotes/${q.id}`, h.adminA))).lines).toEqual(want);
    expect((await portal.getQuote(staff, q.id as string)).lines).toEqual(want);
  });
});

describe('Edura approving a quote made after the trial', () => {
  it('keeps the students active and stops asking for them; other campuses still owe', async () => {
    // Through the API, so the cached list of campuses is refreshed too.
    const north = (
      await h.ok<{ id: string }>(
        h.call('POST', '/campuses', h.adminA, { name: 'North', code: `n-${uniq()}` }),
        201,
      )
    ).id;
    // A second campus's free student, enrolled while the trial still ran.
    await trialEnds(10);
    // Signed in again: the owner now has two campuses to work across.
    const { cookie } = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
    const there = await h.ok<Posted>(
      h.call('POST', '/quotes', cookie, { students: [form()], campusId: north }),
      201,
    );
    expect(there.free).toBe(true);
    await trialEnds(-1);
    const owedNow = () =>
      h.ok<{ campusId: string; userIds: string[] }[]>(h.call('GET', '/quotes/trial-owed', cookie));
    const before = await owedNow();
    expect(before.map((c) => c.campusId).sort()).toEqual([h.A.campusId, north].sort());
    const main = before.find((c) => c.campusId === h.A.campusId);
    const q = await h.ok<Posted>(
      h.call('POST', '/quotes', cookie, { existing: main?.userIds, campusId: h.A.campusId }),
      201,
    );
    // The owner looks at the whole organization here: proof still attaches to the quote.
    const proof = await h.app.inject({
      method: 'PUT',
      url: `/v1/quotes/${q.id}/proof`,
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: Buffer.from('%PDF-1.4 test'),
    });
    expect(proof.statusCode, proof.body).toBe(204);
    await portal.approve(staff, q.id as string, { paymentReference: 'TEST-REF' });
    expect((await owedNow()).map((c) => c.campusId)).toEqual([north]);
    expect(
      (await students())
        .filter((s) => main?.userIds.includes(s.userId))
        .every((s) => s.status === 'active'),
    ).toBe(true);
  });
});
