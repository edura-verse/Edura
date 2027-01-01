import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

/** Fake-engine "photos" (FACE_ENGINE=fake): JSON describing what the real engine would see. */
const shot = (person: string, yaw: number, extra: Record<string, unknown> = {}) =>
  Buffer.from(JSON.stringify({ person, yaw, ...extra })).toString('base64');
const YAW = { front: 0, left: 0.25, right: -0.25 } as const;
const enrolFrames = (person: string) => [
  shot(person, YAW.front),
  shot(person, YAW.left),
  shot(person, YAW.right),
];
// Lahore school point; "inside" is 20 m away, "outside" about 2 km away.
const SCHOOL = { lat: 31.5204, lng: 74.3587 };
const INSIDE = { lat: 31.52058, lng: 74.3587, accuracy: 15 };
const OUTSIDE = { lat: 31.5384, lng: 74.3587, accuracy: 15 };

describe('attendance security: teacher face check-in', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(() => h.close());

  const setLocation = (body: Record<string, unknown>) =>
    h.ok(h.call('PATCH', `/campuses/${h.A.campusId}/location`, h.adminA, body), 204);

  /** Asks for a challenge and answers it with frames in the asked order (or as `answer` says). */
  async function checkIn(
    cookie: string,
    person: string,
    location: typeof INSIDE | null,
    answer?: (order: ('front' | 'left' | 'right')[]) => string[],
  ) {
    const c = await h.ok<{ challengeId: string; order: ('front' | 'left' | 'right')[] }>(
      h.call('GET', '/staff-attendance/challenge', cookie),
    );
    const frames = answer ? answer(c.order) : c.order.map((p) => shot(person, YAW[p]));
    return h.call('POST', '/staff-attendance/check-in', cookie, {
      challengeId: c.challengeId,
      frames,
      location,
    });
  }
  const code = (r: { json: () => unknown }) => (r.json() as { code: string }).code;

  it('campus location is settings:manage only and validated', async () => {
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/campuses/locations', t.cookie)).statusCode).toBe(403);
    const bad = await h.call('PATCH', `/campuses/${h.A.campusId}/location`, h.adminA, {
      lat: 31.5,
    });
    expect(bad.statusCode).toBe(400); // lat without lng
    const rows = await h.ok<{ id: string; lat: number | null }[]>(
      h.call('GET', '/campuses/locations', h.adminA),
    );
    expect(rows.find((r) => r.id === h.A.campusId)?.lat).toBeNull();
  });

  it('plain check-in works until the campus has a location (rollout switch)', async () => {
    const t = await h.teacher(h.adminA);
    const me = await h.ok<{ faceRequired: boolean }>(
      h.call('GET', '/staff-attendance/me', t.cookie),
    );
    expect(me.faceRequired).toBe(false);
    await h.ok(h.call('POST', '/staff-attendance/check-in', t.cookie));
  });

  describe('once the campus location is set', () => {
    beforeAll(async () => {
      await setLocation({ ...SCHOOL, radiusM: 150, staffArriveBy: '23:59', lateGraceMin: 0 });
    });

    it('refuses the plain check-in and asks for enrolment', async () => {
      const t = await h.teacher(h.adminA);
      const me = await h.ok<{ faceRequired: boolean; enrolled: boolean }>(
        h.call('GET', '/staff-attendance/me', t.cookie),
      );
      expect(me).toMatchObject({ faceRequired: true, enrolled: false });
      const r = await h.call('POST', '/staff-attendance/check-in', t.cookie);
      expect(code(r)).toBe('FACE_CHECK_IN_REQUIRED');
      expect(code(await checkIn(t.cookie, 'nobody', INSIDE))).toBe('FACE_NOT_ENROLLED');
    });

    it('enrolment checks the photos, then locks; the Owner grants exactly one re-scan', async () => {
      const t = await h.teacher(h.adminA);
      const enrol = (frames: string[]) =>
        h.call('POST', '/staff-attendance/face', t.cookie, { consent: true, frames });
      expect(
        code(await enrol([shot('t', 0, { faces: 2 }), shot('t', 0.25), shot('t', -0.25)])),
      ).toBe('FACE_NOT_FOUND');
      expect(code(await enrol([shot('t', 0), shot('t', 0), shot('t', 0)]))).toBe('LIVENESS_FAILED');
      expect(code(await enrol([shot('t', 0), shot('x', 0.25), shot('t', -0.25)]))).toBe(
        'FACE_NOT_MATCHED',
      );
      expect((await enrol(enrolFrames('t'))).statusCode).toBe(204);
      expect(code(await enrol(enrolFrames('t')))).toBe('FACE_ALREADY_ENROLLED');

      // Only the Owner (faces:manage) grants a re-scan; a teacher cannot.
      expect(
        (await h.call('POST', `/staff-attendance/faces/${t.userId}/rescan`, t.cookie)).statusCode,
      ).toBe(403);
      await h.ok(h.call('POST', `/staff-attendance/faces/${t.userId}/rescan`, h.adminA), 204);
      expect(
        (await h.ok<{ rescanAllowed: boolean }>(h.call('GET', '/staff-attendance/me', t.cookie)))
          .rescanAllowed,
      ).toBe(true);
      expect((await enrol(enrolFrames('t'))).statusCode).toBe(204);
      expect(code(await enrol(enrolFrames('t')))).toBe('FACE_ALREADY_ENROLLED');
      const audit = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ action: string }>(
          sql`select action from audit_log where entity_id = ${t.userId} and action like 'staff_face.%' order by at`,
        ),
      );
      expect(audit.rows.map((r) => r.action)).toEqual([
        'staff_face.enrolled',
        'staff_face.rescan_granted',
        'staff_face.rescanned',
      ]);
    });

    it('checks in inside the boundary with the asked head turns; once per day', async () => {
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('p'),
        }),
        204,
      );
      const r = await checkIn(t.cookie, 'p', INSIDE);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toMatchObject({ status: 'present', minutesLate: 0 });
      expect(code(await checkIn(t.cookie, 'p', INSIDE))).toBe('RESOURCE_CONFLICT');
      const day = await h.ok<{
        records: {
          userId: string;
          method: string;
          photo: string | null;
          evidence: { distance_m: number };
        }[];
      }>(
        h.call(
          'GET',
          `/staff-attendance/day?date=${new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10)}`,
          h.adminA,
        ),
      );
      const mine = day.records.find((x) => x.userId === t.userId);
      expect(mine?.method).toBe('face');
      expect(mine?.evidence.distance_m).toBeLessThan(50);
      expect(mine?.photo).toBeTruthy();
      const photo = await h.call('GET', `/staff-attendance/photos/${mine?.photo}`, h.adminA);
      expect(photo.statusCode).toBe(200);
      expect(photo.headers['content-type']).toContain('image/jpeg');
      expect(
        (await h.call('GET', `/staff-attendance/photos/${mine?.photo}`, t.cookie)).statusCode,
      ).toBe(403);
    });

    it('deletes photos older than 90 days when someone checks in', async () => {
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('c'),
        }),
        204,
      );
      const old = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ id: string }>(sql`
          insert into check_in_attempts (institution_id, user_id, reason, photo_key, created_at)
          values (${h.A.institutionId}, ${t.userId}, 'FACE_NOT_MATCHED', null, now() - interval '91 days')
          returning id`),
      );
      expect((await checkIn(t.cookie, 'c', INSIDE)).statusCode).toBe(200);
      const left = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute(sql`select 1 from check_in_attempts where id = ${old.rows[0]?.id}`),
      );
      expect(left.rows).toHaveLength(0);
    });

    it('marks a late arrival with minutes late', async () => {
      await setLocation({ staffArriveBy: '00:00', lateGraceMin: 0 });
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('l'),
        }),
        204,
      );
      const r = await checkIn(t.cookie, 'l', INSIDE);
      expect(r.statusCode, r.body).toBe(200);
      const body = r.json() as { status: string; minutesLate: number };
      // Unless the suite runs in the first minute after midnight school time.
      if (body.minutesLate > 0) expect(body.status).toBe('late');
      const month = new Date().toISOString().slice(0, 7);
      const rows = await h.ok<{ userId: string; minutesLate: number; notCheckedIn: number }[]>(
        h.call('GET', `/staff-attendance?month=${month}`, h.adminA),
      );
      const row = rows.find((x) => x.userId === t.userId);
      expect(row?.minutesLate).toBe(body.minutesLate);
      expect(row?.notCheckedIn).toBeGreaterThanOrEqual(0);
      await setLocation({ staffArriveBy: '23:59' });
    });

    it('refuses with a reason, stores each attempt, and tells administrators once on the third', async () => {
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('r'),
        }),
        204,
      );
      expect(code(await checkIn(t.cookie, 'r', OUTSIDE))).toBe('LOCATION_OUTSIDE_SCHOOL');
      expect(code(await checkIn(t.cookie, 'r', { ...INSIDE, accuracy: 500 }))).toBe(
        'LOCATION_TOO_IMPRECISE',
      );
      expect(code(await checkIn(t.cookie, 'someone-else', INSIDE))).toBe('FACE_NOT_MATCHED');
      expect(code(await checkIn(t.cookie, 'r', null))).toBe('LOCATION_OUTSIDE_SCHOOL');
      expect(
        code(await checkIn(t.cookie, 'r', INSIDE, (order) => order.map(() => shot('r', 0)))),
      ).toBe('LIVENESS_FAILED');
      const n = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ attempts: number; alerts: number }>(sql`
          select (select count(*)::int from check_in_attempts where user_id = ${t.userId}) as attempts,
                 (select count(*)::int from notifications where kind = 'check_in_failed'
                    and recipient_user_id = ${h.A.ownerUserId} and title like 'Teach Er%') as alerts`),
      );
      expect(n.rows[0]).toEqual({ attempts: 5, alerts: 1 });
    });

    it('a challenge works once and only for its owner', async () => {
      const t = await h.teacher(h.adminA);
      const other = await h.teacher(h.adminA);
      const c = await h.ok<{ challengeId: string }>(
        h.call('GET', '/staff-attendance/challenge', t.cookie),
      );
      await h.ok(
        h.call('POST', '/staff-attendance/face', other.cookie, {
          consent: true,
          frames: enrolFrames('o'),
        }),
        204,
      );
      const r = await h.call('POST', '/staff-attendance/check-in', other.cookie, {
        challengeId: c.challengeId,
        frames: enrolFrames('o'),
        location: INSIDE,
      });
      expect(code(r)).toBe('CHECK_IN_CHALLENGE_INVALID');
    });

    it('require school Wi-Fi: the boundary is not enough, the school network is', async () => {
      await setLocation({ requireWifi: true });
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('w'),
        }),
        204,
      );
      expect(code(await checkIn(t.cookie, 'w', INSIDE))).toBe('SCHOOL_WIFI_REQUIRED');
      // Test requests come from 127.0.0.1: the Owner adds "this network".
      const net = await h.ok<{ network: string }>(
        h.call('POST', `/campuses/${h.A.campusId}/networks`, h.adminA),
      );
      expect(net.network).toBe('127.0.0.1');
      const r = await checkIn(t.cookie, 'w', null);
      expect(r.statusCode, r.body).toBe(200);
      await setLocation({ requireWifi: false, wifiIps: [] });
    });

    it('archiving a staff member deletes their face; the Owner can delete it too', async () => {
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('d'),
        }),
        204,
      );
      await h.ok(h.call('DELETE', `/staff-attendance/faces/${t.userId}`, h.adminA), 204);
      expect(
        (
          await h.ok<{ enrolled: boolean }>(
            h.call('GET', `/staff-attendance/faces/${t.userId}`, h.adminA),
          )
        ).enrolled,
      ).toBe(false);

      const u = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', u.cookie, {
          consent: true,
          frames: enrolFrames('e'),
        }),
        204,
      );
      const archive = await h.call('POST', `/people/staff/${u.userId}/archive`, h.adminA);
      expect(archive.statusCode, archive.body).toBeLessThan(300);
      const left = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute(sql`select 1 from staff_faces where user_id = ${u.userId}`),
      );
      expect(left.rows).toHaveLength(0);
    });

    it('another school cannot see or touch these faces', async () => {
      const t = await h.teacher(h.adminA);
      await h.ok(
        h.call('POST', '/staff-attendance/face', t.cookie, {
          consent: true,
          frames: enrolFrames('z'),
        }),
        204,
      );
      expect(
        (await h.call('POST', `/staff-attendance/faces/${t.userId}/rescan`, h.adminB)).statusCode,
      ).toBe(404);
    });
  });
});
