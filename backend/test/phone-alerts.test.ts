import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36';
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0';
const SCHOOL = { lat: 31.5204, lng: 74.3587 };
const INSIDE = { lat: 31.52058, lng: 74.3587, accuracy: 15 };
const OUTSIDE = { lat: 31.5384, lng: 74.3587, accuracy: 15 };
const id = (r: { id: string }) => r.id;

describe('attendance security: student phone alerts', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  let classId: string;
  let teacher: Awaited<ReturnType<typeof h.teacher>>;
  const today = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

  beforeAll(async () => {
    h = await harness();
    const c = h.adminA;
    // Every day is a school day and school runs all day, so the suite works whenever it runs.
    await h.ok(h.call('PUT', '/settings', c, { workingDays: [1, 2, 3, 4, 5, 6, 7] }), 204);
    await h.ok(
      h.call('PATCH', `/campuses/${h.A.campusId}/location`, c, {
        ...SCHOOL,
        radiusM: 150,
        schoolStarts: '00:00',
        schoolEnds: '23:59:59',
      }),
      204,
    );
    const y = new Date().getFullYear();
    const session = id(
      await h.ok(
        h.call('POST', '/academics/sessions', c, {
          name: `${y}-${y + 1}`,
          startsOn: `${y - 1}-01-01`,
          endsOn: `${y + 1}-12-31`,
          isCurrent: true,
        }),
        201,
      ),
    );
    const sec = id(
      await h.ok(h.call('POST', '/academics/sections', c, { name: 'A', sessionId: session }), 201),
    );
    classId = id(
      await h.ok(h.call('POST', '/academics/classes', c, { sectionId: sec, name: 'Grade 7' }), 201),
    );
    teacher = await h.teacher(c);
    await h.ok(
      h.call('PATCH', `/academics/classes/${classId}`, c, { classTeacherUserId: teacher.userId }),
      204,
    );
  });
  afterAll(() => h.close());

  async function kid() {
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, h.adminA, {
        studentUserIds: [k.userId],
      }),
    );
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    return { ...k, cookie };
  }
  const ping = (cookie: string, ua: string, body: Record<string, unknown>) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/presence',
      headers: {
        cookie,
        'user-agent': ua,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        deviceId: `dev-${Math.random().toString(36).slice(2, 12)}`,
        touch: true,
        coarse: true,
        ...body,
      },
    });
  const alerts = async (studentName: string) =>
    (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ n: number }>(sql`
          select count(*)::int as n from notifications
          where kind = 'phone_alert' and recipient_user_id = ${teacher.userId} and title like ${`${studentName} %`}`),
      )
    ).rows[0]?.n;
  const nameOf = (k: { username: string }) => `Kid ${k.username}`;
  const mark = (studentUserId: string, status: string) =>
    h.ok(
      h.call('PUT', '/class-attendance', h.adminA, {
        classId,
        date: today(),
        marks: [{ studentUserId, status }],
      }),
    );

  it('a phone inside the school alerts the class teacher once; later sightings do not repeat it', async () => {
    const k = await kid();
    const r = await ping(k.cookie, PHONE, { location: INSIDE });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ recorded: true });
    await ping(k.cookie, PHONE, { location: OUTSIDE });
    expect(await alerts(nameOf(k))).toBe(1);
    const list = await h.ok<{ name: string; status: string; evidence: string[] }[]>(
      h.call('GET', '/phones', teacher.cookie),
    );
    const row = list.find((x) => x.name === nameOf(k));
    expect(row?.status).toBe('alerted');
    expect(row?.evidence).toContain('Location inside campus');
  });

  it('laptops are ignored', async () => {
    const k = await kid();
    const r = await ping(k.cookie, LAPTOP, { touch: false, coarse: false, location: INSIDE });
    expect(r.json()).toEqual({ recorded: false });
  });

  it('outside with no register mark: seen, no alert', async () => {
    const k = await kid();
    await ping(k.cookie, PHONE, { location: OUTSIDE });
    expect(await alerts(nameOf(k))).toBe(0);
  });

  it('sighting then register: marking present raises the alert', async () => {
    const k = await kid();
    await ping(k.cookie, PHONE, { location: 'denied' });
    expect(await alerts(nameOf(k))).toBe(0);
    await mark(k.userId, 'present');
    expect(await alerts(nameOf(k))).toBe(1);
    await mark(k.userId, 'late'); // marking again does not alert again
    expect(await alerts(nameOf(k))).toBe(1);
  });

  it('register then sighting: a present student is alerted whatever the location says', async () => {
    const k = await kid();
    await mark(k.userId, 'present');
    await ping(k.cookie, PHONE, { location: OUTSIDE });
    expect(await alerts(nameOf(k))).toBe(1);
    const row = (
      await h.ok<{ name: string; evidence: string[] }[]>(h.call('GET', '/phones', h.adminA))
    ).find((x) => x.name === nameOf(k));
    expect(row?.evidence[0]).toMatch(/fake location or left campus/);
  });

  it('phone collected closes it; a school device is ignored from then on', async () => {
    const k = await kid();
    const deviceId = 'school-tablet-0001';
    await ping(k.cookie, PHONE, { deviceId, location: INSIDE });
    const row = (
      await h.ok<{ id: string; name: string }[]>(h.call('GET', '/phones', h.adminA))
    ).find((x) => x.name === nameOf(k));
    // A class teacher may close their own student's alert, but only administrators mark school devices.
    expect(
      (await h.call('POST', `/phones/${row?.id}/school-device`, teacher.cookie)).statusCode,
    ).toBe(403);
    await h.ok(h.call('POST', `/phones/${row?.id}/school-device`, h.adminA), 204);

    const other = await kid();
    const r = await ping(other.cookie, PHONE, { deviceId, location: INSIDE });
    expect(r.json()).toEqual({ recorded: false });
    expect(await alerts(nameOf(other))).toBe(0);

    const third = await kid();
    await ping(third.cookie, PHONE, { location: INSIDE });
    const t = (
      await h.ok<{ id: string; name: string }[]>(h.call('GET', '/phones', teacher.cookie))
    ).find((x) => x.name === nameOf(third));
    await h.ok(h.call('POST', `/phones/${t?.id}/collected`, teacher.cookie), 204);
    const after = (
      await h.ok<{ name: string; status: string }[]>(h.call('GET', '/phones', h.adminA))
    ).find((x) => x.name === nameOf(third));
    expect(after?.status).toBe('collected');
  });

  it('a teacher who is not the class teacher sees nothing; students cannot list', async () => {
    const k = await kid();
    await ping(k.cookie, PHONE, { location: INSIDE });
    const stranger = await h.teacher(h.adminA);
    expect(await h.ok<unknown[]>(h.call('GET', '/phones', stranger.cookie))).toEqual([]);
    expect((await h.call('GET', '/phones', k.cookie)).statusCode).toBe(403);
  });

  it('server activity from a phone is a sighting too (waits for the page before alerting)', async () => {
    const k = await kid();
    await h.app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { cookie: k.cookie, 'user-agent': PHONE },
    });
    await new Promise((r) => setTimeout(r, 500)); // fire-and-forget write
    const rows = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute<{ page_seen: boolean; alerted_at: string | null }>(
        sql`select page_seen, alerted_at::text from phone_sightings where student_user_id = ${k.userId}`,
      ),
    );
    expect(rows.rows).toEqual([{ page_seen: false, alerted_at: null }]);
  });
  it("another campus's administrator sees neither the phones nor the staff check-ins here", async () => {
    const k = await kid();
    await ping(k.cookie, PHONE, { location: INSIDE });
    const campus = await h.ok<{ id: string }>(
      h.call('POST', '/campuses', h.adminA, {
        name: 'North',
        code: `north-${Date.now() % 100000}`,
      }),
      201,
    );
    const email = `ca-${Date.now()}@example.test`;
    const made = await h.ok<{ tempPassword: string }>(
      h.call('POST', `/campuses/${campus.id}/administrators`, h.adminA, {
        name: 'North Admin',
        email,
      }),
      201,
    );
    // The fixture relaxes MFA for owners only; relax it for this role too (not what is tested here).
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update roles set requires_mfa = false where institution_id = ${h.A.institutionId}`,
      ),
    );
    const north = await h.signIn({ email }, made.tempPassword);
    const phones = await h.ok<{ name: string }[]>(h.call('GET', '/phones', north));
    expect(phones.find((x) => x.name === nameOf(k))).toBeUndefined();
    const day = await h.ok<{ records: unknown[]; attempts: unknown[] }>(
      h.call('GET', `/staff-attendance/day?date=${today()}`, north),
    );
    expect(day.records).toEqual([]);
  });
});
