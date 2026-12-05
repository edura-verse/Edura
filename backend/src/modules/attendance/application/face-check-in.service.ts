import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { TtlCache } from '../../../platform/cache/ttl-cache.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { ErrorCode } from '../../../platform/errors/error-codes.js';
import {
  FACE_ENGINE,
  type FaceEngine,
  type FaceReading,
  MIN_BOX,
  MIN_SCORE,
} from '../../../platform/faces/engine.js';
import {
  cosine,
  MATCH,
  POSES,
  type Pose,
  posesMatch,
  randomOrder,
  template,
  yawOf,
} from '../../../platform/faces/liveness.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { holdersOf, notifyUsers } from '../../communications/application/notify.js';
import {
  type CampusPlace,
  campusAround,
  campusOnNetwork,
  distanceM,
  lateness,
  MAX_ACCURACY_M,
  type Reading,
} from '../domain/presence.js';

const CHALLENGE_MS = 60_000;
const PHOTO_DAYS = 90;
const FAILS_TO_ALERT = 3;

interface Place extends CampusPlace {
  status: string;
  requireWifi: boolean;
  staffArriveBy: string | null;
  lateGraceMin: number;
}
interface Challenge {
  userId: string;
  institutionId: string;
  order: Pose[];
}
export interface CheckInInput {
  challengeId: string;
  frames: Buffer[];
  location: Reading | null;
  /** The caller's address (school network check). */
  ip: string;
  /** Cloudflare's visitor-location estimate of that address, when the edge sends it. */
  ipPoint?: { lat: number; lng: number };
}

const campusOf = (a: Actor) => ('campusId' in a.campus ? a.campus.campusId : null);

/**
 * Teacher face check-in (spec 2026-12-05 part A): enrolment (locked; the Owner grants one
 * re-scan), a one-time random head-turn challenge, location by school network or campus boundary,
 * lateness, refused attempts with their selfie, and the 90-day photo clean-up.
 */
@Injectable()
export class FaceCheckInService {
  private readonly log = new Logger('face-check-in');
  // ponytail: in-process like the rate limiters (single API node); a second node needs a shared store.
  private readonly challenges = new TtlCache<Challenge>(CHALLENGE_MS);

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FACE_ENGINE) private readonly engine: FaceEngine,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  /** Organization scope: staff attendance is written to the campus the person was found at. */
  private org<T>(a: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      fn,
    );
  }

  private audit(tx: Tx, a: Actor, action: string, userId: string, meta?: Record<string, unknown>) {
    return recordAudit(tx, {
      institutionId: a.institutionId,
      actorUserId: a.userId,
      action,
      entityType: 'user',
      entityId: userId,
      meta,
    });
  }

  private async places(tx: Tx): Promise<Place[]> {
    return (
      await tx.execute<{
        id: string;
        status: string;
        lat: number | null;
        lng: number | null;
        radius_m: number;
        wifi_ips: string[];
        require_wifi: boolean;
        staff_arrive_by: string | null;
        late_grace_min: number;
      }>(sql`
        select id, status, lat, lng, radius_m, wifi_ips, require_wifi, staff_arrive_by::text, late_grace_min
        from campuses where status = 'active'`)
    ).rows.map((r) => ({
      id: r.id,
      status: r.status,
      lat: r.lat,
      lng: r.lng,
      radiusM: r.radius_m,
      wifiIps: r.wifi_ips,
      requireWifi: r.require_wifi,
      staffArriveBy: r.staff_arrive_by,
      lateGraceMin: r.late_grace_min,
    }));
  }

  /**
   * Rollout switch: face check-in is enforced once the caller's campus has a location (at
   * organization level, once any campus has one). Until then the plain check-in keeps working.
   */
  private required(a: Actor, places: Place[]) {
    const mine = campusOf(a);
    const located = (p: Place) => p.lat !== null;
    return mine ? places.some((p) => p.id === mine && located(p)) : places.some(located);
  }

  /** For the check-in prompt and the staff-attendance page. */
  status(a: Actor) {
    return this.org(a, async (tx) => {
      const [f] = (
        await tx.execute<{ rescans_allowed: number }>(
          sql`select rescans_allowed from staff_faces where user_id = ${a.userId}`,
        )
      ).rows;
      return {
        faceRequired: this.required(a, await this.places(tx)),
        enrolled: Boolean(f),
        rescanAllowed: (f?.rescans_allowed ?? 0) > 0,
      };
    });
  }

  /** The plain (no face) check-in is refused once the campus enforces face check-in. */
  async assertPlainAllowed(a: Actor) {
    if (await this.org(a, async (tx) => this.required(a, await this.places(tx))))
      throw new AppError('FACE_CHECK_IN_REQUIRED');
  }

  private async savePhoto(a: Actor, jpeg: Buffer | undefined): Promise<string | null> {
    if (!this.store || !jpeg) return null;
    const key = `${a.institutionId}/${randomUUID()}`;
    try {
      await this.store.put(key, jpeg, 'image/jpeg');
      return key;
    } catch (e) {
      this.log.warn(`selfie not stored: ${(e as Error).message}`); // the check-in itself still counts
      return null;
    }
  }

  private async dropPhotos(keys: (string | null | undefined)[]) {
    for (const k of keys) {
      if (k && this.store) await this.store.delete(k).catch(() => undefined);
    }
  }

  private async readAll(frames: Buffer[]): Promise<FaceReading[]> {
    const out: FaceReading[] = [];
    // One at a time: face matching is CPU work, and three in parallel only queue on the same cores.
    for (const f of frames) out.push(await this.engine.read(f));
    return out;
  }

  // ── Enrolment ──────────────────────────────────────────────────────────
  /** Three captures: straight, turned left, turned right. Locked once stored. */
  async enrol(a: Actor, frames: Buffer[]) {
    const readings = await this.readAll(frames);
    const faces = readings.map((r) => r.face);
    if (
      readings.some((r) => r.count !== 1) ||
      faces.some((f) => !f || f.score < MIN_SCORE || f.box[2] < MIN_BOX)
    )
      throw new AppError('FACE_NOT_FOUND');
    const ok = faces as NonNullable<FaceReading['face']>[];
    if (
      !posesMatch(
        POSES,
        ok.map((f) => yawOf(f.landmarks)),
      )
    )
      throw new AppError('LIVENESS_FAILED');
    for (let i = 0; i < ok.length; i++)
      for (let j = i + 1; j < ok.length; j++)
        if (
          cosine((ok[i] as (typeof ok)[0]).embedding, (ok[j] as (typeof ok)[0]).embedding) < MATCH
        )
          throw new AppError('FACE_NOT_MATCHED');
    const tpl = template(ok.map((f) => f.embedding));
    const photoKey = await this.savePhoto(a, frames[0]);
    try {
      const old = await this.org(a, async (tx) => {
        const [cur] = (
          await tx.execute<{ rescans_allowed: number; photo_key: string | null }>(
            sql`select rescans_allowed, photo_key from staff_faces where user_id = ${a.userId} for update`,
          )
        ).rows;
        if (cur && cur.rescans_allowed < 1) throw new AppError('FACE_ALREADY_ENROLLED');
        const arr = sql`array[${sql.join(
          tpl.map((x) => sql`${x}`),
          sql`, `,
        )}]::real[]`;
        await tx.execute(sql`
          insert into staff_faces (institution_id, user_id, template, photo_key, consent_at)
          values (${a.institutionId}, ${a.userId}, ${arr}, ${photoKey}, now())
          on conflict (institution_id, user_id) do update set template = excluded.template,
            photo_key = excluded.photo_key, consent_at = now(), enrolled_at = now(), rescans_allowed = 0`);
        await this.audit(tx, a, cur ? 'staff_face.rescanned' : 'staff_face.enrolled', a.userId);
        return cur?.photo_key;
      });
      await this.dropPhotos([old]);
    } catch (e) {
      await this.dropPhotos([photoKey]);
      throw e;
    }
  }

  /** The Owner lets a staff member replace their face once. */
  grantRescan(a: Actor, userId: string) {
    return this.org(a, async (tx) => {
      const r = await tx.execute(
        sql`update staff_faces set rescans_allowed = 1 where user_id = ${userId}`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'staff_face.rescan_granted', userId);
    });
  }

  /** "Delete face data": the template and reference photo go; the person is then recorded by hand. */
  async deleteFace(a: Actor, userId: string) {
    const key = await this.org(a, async (tx) => {
      const [r] = (
        await tx.execute<{ photo_key: string | null }>(
          sql`delete from staff_faces where user_id = ${userId} returning photo_key`,
        )
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'staff_face.deleted', userId);
      return r.photo_key;
    });
    await this.dropPhotos([key]);
  }

  /** For a staff member's page: whether a face is on file and a re-scan is waiting. */
  faceOf(a: Actor, userId: string) {
    return this.org(a, async (tx) => {
      const [r] = (
        await tx.execute<{ enrolled_at: string; rescans_allowed: number }>(
          sql`select enrolled_at::text, rescans_allowed from staff_faces where user_id = ${userId}`,
        )
      ).rows;
      return {
        enrolled: Boolean(r),
        enrolledAt: r?.enrolled_at ?? null,
        rescanAllowed: (r?.rescans_allowed ?? 0) > 0,
      };
    });
  }

  // ── Daily check-in ─────────────────────────────────────────────────────
  /** A one-time challenge (60 s) with the three poses in a random order. */
  challenge(a: Actor) {
    const challengeId = randomUUID();
    const order = randomOrder();
    this.challenges.set(challengeId, { userId: a.userId, institutionId: a.institutionId, order });
    return { challengeId, order, expiresInS: CHALLENGE_MS / 1000 };
  }

  /** Stores a refused attempt with its selfie, tells administrators on the third of the day, then refuses. */
  private async refuse(a: Actor, reason: ErrorCode, front: Buffer | undefined): Promise<never> {
    const photoKey = await this.savePhoto(a, front);
    await this.org(a, async (tx) => {
      await tx.execute(sql`
        insert into check_in_attempts (institution_id, user_id, reason, photo_key)
        values (${a.institutionId}, ${a.userId}, ${reason}, ${photoKey})`);
      const today = await todayFor(tx);
      const [n] = (
        await tx.execute<{ n: number; name: string }>(sql`
          select count(*)::int as n, (select display_name from users where id = ${a.userId}) as name
          from check_in_attempts
          where user_id = ${a.userId}
            and (created_at at time zone coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi'))::date = ${today}::date`)
      ).rows;
      if (n?.n === FAILS_TO_ALERT) {
        await notifyUsers(tx, a.institutionId, await holdersOf(tx, 'staffattendance:manage'), {
          kind: 'check_in_failed',
          title: `${n.name} failed to check in ${FAILS_TO_ALERT} times today`,
          body: 'See the attempts and their photos on the staff attendance page.',
          link: '/people/staff-attendance',
          campusId: campusOf(a) ?? undefined,
        });
      }
    });
    throw new AppError(reason);
  }

  async checkIn(a: Actor, input: CheckInInput) {
    const ch = this.challenges.get(input.challengeId);
    this.challenges.delete(input.challengeId); // one attempt per challenge
    if (!ch || ch.userId !== a.userId || ch.institutionId !== a.institutionId)
      throw new AppError('CHECK_IN_CHALLENGE_INVALID');
    if (input.frames.length !== ch.order.length) throw new AppError('FACE_NOT_FOUND');
    const front = input.frames[ch.order.indexOf('front')];

    const ctx = await this.org(a, async (tx) => {
      const [face] = (
        await tx.execute<{ template: number[] }>(
          sql`select template from staff_faces where user_id = ${a.userId}`,
        )
      ).rows;
      const [now] = (
        await tx.execute<{ t: string }>(sql`
          select to_char(now() at time zone coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi'), 'HH24:MI:SS') as t`)
      ).rows;
      return { face, places: await this.places(tx), localTime: now?.t ?? '00:00:00' };
    });
    if (!ctx.face) throw new AppError('FACE_NOT_ENROLLED');

    // Location: a school network, or (unless the campus requires its Wi-Fi) inside its boundary.
    const located = ctx.places.filter((p) => p.lat !== null);
    const onNet = campusOnNetwork(input.ip, ctx.places) as Place | undefined;
    let campus: Place | undefined = onNet;
    let distance: number | null = null;
    if (!campus) {
      const open = located.filter((p) => !p.requireWifi);
      const loc = input.location;
      if (!open.length) await this.refuse(a, 'SCHOOL_WIFI_REQUIRED', front);
      if (!loc) await this.refuse(a, 'LOCATION_OUTSIDE_SCHOOL', front);
      const reading = loc as Reading;
      if (reading.accuracy > MAX_ACCURACY_M) await this.refuse(a, 'LOCATION_TOO_IMPRECISE', front);
      const m = campusAround(reading, open);
      if (!m.campus) {
        const wifiOnly = campusAround(
          reading,
          located.filter((p) => p.requireWifi),
        ).campus;
        await this.refuse(a, wifiOnly ? 'SCHOOL_WIFI_REQUIRED' : 'LOCATION_OUTSIDE_SCHOOL', front);
      }
      campus = m.campus as Place;
      distance = m.distanceM;
    }

    // Face: one face per frame, each matching the template; then the head turns in the asked order.
    const readings = await this.readAll(input.frames);
    if (readings.some((r) => r.count !== 1 || !r.face))
      await this.refuse(a, 'FACE_NOT_FOUND', front);
    const faces = readings.map((r) => r.face as NonNullable<FaceReading['face']>);
    const score = Math.min(...faces.map((f) => cosine(f.embedding, ctx.face?.template ?? [])));
    if (score < MATCH) await this.refuse(a, 'FACE_NOT_MATCHED', front);
    if (
      !posesMatch(
        ch.order,
        faces.map((f) => yawOf(f.landmarks)),
      )
    )
      await this.refuse(a, 'LIVENESS_FAILED', front);

    const late = lateness(ctx.localTime, campus.staffArriveBy, campus.lateGraceMin);
    const evidence = {
      wifi: Boolean(onNet),
      distance_m: distance,
      accuracy_m: input.location ? Math.round(input.location.accuracy) : null,
      face_score: Math.round(score * 1000) / 1000,
      ip_city_km:
        input.ipPoint && input.location
          ? Math.round(distanceM(input.ipPoint, input.location) / 1000)
          : null,
    };
    const photoKey = await this.savePhoto(a, front);
    const result = await this.org(a, async (tx) => {
      const today = await todayFor(tx);
      const r = await tx.execute(sql`
        insert into staff_attendance (institution_id, campus_id, user_id, on_date, status, check_in, recorded_by,
          minutes_late, method, photo_key, evidence)
        values (${a.institutionId}, ${campus.id}, ${a.userId}, ${today}::date, ${late.late ? 'late' : 'present'}, now(),
          ${a.userId}, ${late.minutes}, 'face', ${photoKey}, ${JSON.stringify(evidence)}::jsonb)
        on conflict (user_id, on_date) do update set check_in = now(), campus_id = excluded.campus_id,
          status = case when staff_attendance.status = 'absent' then excluded.status else staff_attendance.status end,
          minutes_late = excluded.minutes_late, method = 'face', photo_key = excluded.photo_key, evidence = excluded.evidence
        where staff_attendance.check_in is null`);
      if (!r.rowCount) return null; // already checked in today
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'staff_attendance.check_in',
        entityType: 'staff_attendance',
        entityId: a.userId,
        meta: { method: 'face', late: late.late },
      });
      return { date: today, status: late.late ? 'late' : 'present', minutesLate: late.minutes };
    });
    if (!result) {
      await this.dropPhotos([photoKey]);
      throw new AppError('RESOURCE_CONFLICT');
    }
    await this.cleanup(a).catch((e) => this.log.warn(`photo clean-up: ${(e as Error).message}`));
    return result;
  }

  /** Photos are kept 90 days. No scheduler exists, so expired ones go whenever someone checks in. */
  private async cleanup(a: Actor) {
    const keys = await this.org(a, async (tx) => {
      const old = (
        await tx.execute<{ k: string | null }>(sql`
          delete from check_in_attempts where id in (
            select id from check_in_attempts where created_at < now() - make_interval(days => ${PHOTO_DAYS}::int) limit 200)
          returning photo_key as k`)
      ).rows;
      const kept = (
        await tx.execute<{ k: string }>(sql`
          with x as (select user_id, on_date, photo_key from staff_attendance
                     where photo_key is not null and on_date < current_date - ${PHOTO_DAYS}::int limit 200)
          update staff_attendance s set photo_key = null from x
          where s.user_id = x.user_id and s.on_date = x.on_date returning x.photo_key as k`)
      ).rows;
      return [...old, ...kept].map((r) => r.k);
    });
    await this.dropPhotos(keys);
  }

  // ── Records ────────────────────────────────────────────────────────────
  /** A stored selfie (check-in or refused attempt), for staff-attendance managers. */
  async photo(a: Actor, key: string): Promise<Buffer> {
    const full = `${a.institutionId}/${key}`;
    const known = await this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute(sql`
        select 1 from staff_attendance where photo_key = ${full}
        union all select 1 from check_in_attempts c join memberships m on m.user_id = c.user_id
          where c.photo_key = ${full} and ${memberInScope('m')} limit 1`);
      return r.rows.length > 0;
    });
    const body = known && this.store ? await this.store.get(full) : null;
    if (!body) throw new AppError('RESOURCE_NOT_FOUND');
    return body;
  }

  /** Who checked in on a day (time, status, method, selfie, evidence) and the refused attempts. */
  day(a: Actor, date: string) {
    // The caller's own campus scope: a campus administrator sees only their campus's staff.
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const records = (
        await tx.execute<{
          user_id: string;
          name: string;
          status: string;
          check_in: string | null;
          check_out: string | null;
          minutes_late: number;
          method: string;
          photo_key: string | null;
          evidence: Record<string, unknown> | null;
          campus: string | null;
        }>(sql`
          select s.user_id, u.display_name as name, s.status, s.check_in::text, s.check_out::text, s.minutes_late,
            s.method, s.photo_key, s.evidence, c.name as campus
          from staff_attendance s join users u on u.id = s.user_id left join campuses c on c.id = s.campus_id
          where s.on_date = ${date}::date order by s.check_in nulls last, u.display_name`)
      ).rows;
      const attempts = (
        await tx.execute<{
          id: string;
          user_id: string;
          name: string;
          reason: string;
          photo_key: string | null;
          at: string;
        }>(sql`
          select a.id, a.user_id, u.display_name as name, a.reason, a.photo_key, a.created_at::text as at
          from check_in_attempts a join users u on u.id = a.user_id
          join memberships m on m.user_id = a.user_id
          where ${memberInScope('m')} and (a.created_at at time zone coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi'))::date = ${date}::date
          order by a.created_at`)
      ).rows;
      const photo = (k: string | null) => (k ? (k.split('/')[1] ?? null) : null);
      return {
        date,
        records: records.map((r) => ({
          userId: r.user_id,
          name: r.name,
          status: r.status,
          checkIn: r.check_in,
          checkOut: r.check_out,
          minutesLate: r.minutes_late,
          method: r.method,
          campus: r.campus,
          photo: photo(r.photo_key),
          evidence: r.evidence,
          // Shown as a warning: the network's city is far from where the phone said it was.
          warning:
            typeof r.evidence?.ip_city_km === 'number' && r.evidence.ip_city_km > 150
              ? 'IP location far from GPS location'
              : null,
        })),
        attempts: attempts.map((x) => ({
          id: x.id,
          userId: x.user_id,
          name: x.name,
          reason: x.reason,
          at: x.at,
          photo: photo(x.photo_key),
        })),
      };
    });
  }
}
