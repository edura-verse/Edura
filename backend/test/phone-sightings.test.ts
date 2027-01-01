import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { JobRunner, runDueJobs } from '../src/platform/jobs/runner.js';
import { harness } from './harness.js';

const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36';

/** The phone alerts were removed: nothing is recorded, and what was recorded before still expires. */
describe('students’ phones', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(() => h.close());

  const inA = <T>(fn: Parameters<typeof h.db.withTenant<T>>[1]) =>
    h.db.withTenant(
      { tenantId: h.A.institutionId, actorUserId: h.A.ownerUserId, campus: ALL_CAMPUSES },
      fn,
    );
  const days = () =>
    inA(async (tx) =>
      (
        await tx.execute<{ ago: number }>(
          sql`select current_date - on_date as ago from phone_sightings order by 1`,
        )
      ).rows.map((r) => r.ago),
    );

  it('records nothing for a student signed in on a phone', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const me = await h.app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { cookie, 'user-agent': PHONE },
    });
    expect(me.statusCode).toBe(200);
    expect((await h.call('POST', '/presence', cookie, {})).statusCode).toBe(404);
    expect((await h.call('GET', '/phones', h.adminA)).statusCode).toBe(404);
    expect(await days()).toEqual([]);
  });

  it('deletes what was recorded before once it is 90 days old', async () => {
    const k = await h.student(h.adminA);
    await inA((tx) =>
      tx.execute(sql`
        insert into phone_sightings (institution_id, campus_id, student_user_id, on_date)
        select ${h.A.institutionId}, ${h.A.campusId}, ${k.userId}, current_date - n
        from unnest(array[1, 90, 91, 400]) as n`),
    );
    // A fixed future hour, so this run's job is new whatever ran before.
    await new JobRunner(h.db).scheduleDue(new Date('2032-02-01T09:00:00Z'));
    // One pass works at most 100 organizations and the database holds every test file's.
    let passes = 0;
    while ((await days()).length > 2 && passes++ < 50) await runDueJobs(h.db);
    expect(await days()).toEqual([1, 90]);
  });
});
