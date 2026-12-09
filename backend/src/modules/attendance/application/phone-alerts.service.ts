import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { TtlCache } from '../../../platform/cache/ttl-cache.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { BillingService } from '../../billing/application/billing.service.js';
import { holdersOf, notifyUsers } from '../../communications/application/notify.js';
import { evidenceOf, type SeenLocation, shouldAlert } from '../domain/phone-alert.js';
import {
  insideCampus,
  isPhoneUa,
  MAX_ACCURACY_M,
  networkKey,
  type Reading,
} from '../domain/presence.js';

const KEEP_DAYS = 90;
const TZ = sql`coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi')`;
const RANK = sql`array['none', 'unavailable', 'denied', 'outside', 'inside']`;

export interface Seen {
  institutionId: string;
  userId: string;
  sessionId: string;
  ua: string | undefined;
  ip: string;
}
export interface PagePing {
  deviceId: string;
  touch: boolean;
  coarse: boolean;
  location: Reading | 'denied' | 'unavailable';
}

/**
 * Raises the day's alert for every given student whose phone sighting now meets the rule (spec
 * part B). Called when a sighting arrives and when the register is marked, so the order does not
 * matter. One alert per student per day: later sightings update the row without notifying again.
 */
export async function evaluatePhoneAlerts(tx: Tx, institutionId: string, studentIds: string[]) {
  if (!studentIds.length) return;
  const rows = (
    await tx.execute<{
      id: string;
      campus_id: string;
      name: string;
      on_wifi: boolean;
      location: SeenLocation;
      page_seen: boolean;
      ago_ms: number;
      present: boolean;
      class_teacher: string | null;
    }>(sql`
      select p.id, p.campus_id, u.display_name as name, p.on_wifi, p.location, p.page_seen,
        (extract(epoch from now() - p.first_seen) * 1000)::float8 as ago_ms,
        exists (select 1 from class_attendance a where a.student_user_id = p.student_user_id
                and a.on_date = p.on_date and a.status in ('present', 'late')) as present,
        (select c.class_teacher_user_id from class_enrolments e join classes c on c.id = e.class_id
           join academic_sessions y on y.id = e.session_id and y.is_current
           where e.student_user_id = p.student_user_id and e.status = 'enrolled' limit 1) as class_teacher
      from phone_sightings p join users u on u.id = p.student_user_id
      where p.student_user_id in (${inList(studentIds)}) and p.on_date = (now() at time zone ${TZ})::date
        and p.alerted_at is null and p.closed_as is null`)
  ).rows;
  let admins: string[] | null = null;
  for (const r of rows) {
    const facts = {
      onWifi: r.on_wifi,
      location: r.location,
      pageSeen: r.page_seen,
      firstSeenMsAgo: r.ago_ms,
      markedPresent: r.present,
    };
    if (!shouldAlert(facts)) continue;
    const won = await tx.execute(
      sql`update phone_sightings set alerted_at = now() where id = ${r.id} and alerted_at is null`,
    );
    if (!won.rowCount) continue; // another request raised it first
    admins ??= await holdersOf(tx, 'academics:manage');
    await notifyUsers(
      tx,
      institutionId,
      [...admins, ...(r.class_teacher ? [r.class_teacher] : [])],
      {
        kind: 'phone_alert',
        title: `${r.name} used a phone during class hours`,
        body: `${evidenceOf(facts).join('. ')}.`,
        link: '/academics/phones',
        campusId: r.campus_id,
      },
    );
  }
}

/** Student phone use in school hours (spec 2026-12-05 part B). */
@Injectable()
export class PhoneAlertsService {
  // ponytail: in-process (single API node), like the rate limiters.
  /** One server sighting per session per minute, like the session touch. */
  private readonly throttle = new TtlCache<true>(60_000);
  /** Sessions whose page reported a school device: ignored for the day. */
  private readonly schoolSessions = new TtlCache<true>(24 * 3600_000);

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(BillingService) private readonly billing: BillingService,
  ) {}

  private org<T>(institutionId: string, userId: string, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      fn,
    );
  }

  /** Signal 1: any request from a student's phone or tablet (cannot be blocked by the page). */
  async serverSighting(s: Seen) {
    if (!isPhoneUa(s.ua) || this.schoolSessions.get(s.sessionId) || this.throttle.get(s.sessionId))
      return;
    this.throttle.set(s.sessionId, true);
    await this.record(s, null);
  }

  /** Signal 2: the open page's report (device id, touch, location). Laptops and desktops are ignored. */
  async pageSighting(s: Seen, p: PagePing): Promise<{ recorded: boolean }> {
    if (!isPhoneUa(s.ua) && !(p.touch && p.coarse)) return { recorded: false };
    const school = await this.org(s.institutionId, s.userId, async (tx) => {
      const r = await tx.execute(sql`select 1 from school_devices where device_id = ${p.deviceId}`);
      return r.rows.length > 0;
    });
    if (school) {
      this.schoolSessions.set(s.sessionId, true);
      return { recorded: false };
    }
    return { recorded: await this.record(s, p) };
  }

  private async record(s: Seen, p: PagePing | null): Promise<boolean> {
    const plan = await this.billing.planOf(s.institutionId, s.userId);
    if (!plan.features.includes('phone_alerts')) return false;
    return this.org(s.institutionId, s.userId, async (tx) => {
      const [st] = (
        await tx.execute<{
          campus_id: string;
          lat: number | null;
          lng: number | null;
          radius_m: number;
          wifi_ips: string[];
          in_hours: boolean;
          today: string;
        }>(sql`
          with now_local as (select (now() at time zone ${TZ}) as t)
          select s.campus_id, c.lat, c.lng, c.radius_m, c.wifi_ips, (select t::date::text from now_local) as today,
            (c.school_starts is not null and c.school_ends is not null
              and (select t::time from now_local) between c.school_starts and c.school_ends
              and extract(isodow from (select t from now_local))::int = any(
                    coalesce((select working_days from institution_settings limit 1), '{1,2,3,4,5,6}'))
              and not exists (select 1 from calendar_events e where e.category = 'holiday' and e.status = 'published'
                    and (e.campus_id is null or e.campus_id = s.campus_id)
                    and (select t::date from now_local) between e.starts_on and e.ends_on)) as in_hours
          from students s join campuses c on c.id = s.campus_id
          where s.user_id = ${s.userId} and s.archived_at is null`)
      ).rows;
      if (!st?.in_hours) return false;
      const onWifi = st.wifi_ips.includes(networkKey(s.ip));
      let location: SeenLocation = 'none';
      let distance: number | null = null;
      let accuracy: number | null = null;
      if (p?.location === 'denied' || p?.location === 'unavailable') location = p.location;
      else if (p?.location) {
        accuracy = Math.round(p.location.accuracy);
        if (p.location.accuracy > MAX_ACCURACY_M) location = 'unavailable';
        else {
          const m = insideCampus(p.location, {
            id: st.campus_id,
            lat: st.lat,
            lng: st.lng,
            radiusM: st.radius_m,
            wifiIps: [],
          });
          location = st.lat === null ? 'none' : m.inside ? 'inside' : 'outside';
          distance = Number.isFinite(m.distanceM) ? m.distanceM : null;
        }
      }
      await tx.execute(sql`
        insert into phone_sightings (institution_id, campus_id, student_user_id, on_date, session_ids, device_id,
          on_wifi, location, distance_m, accuracy_m, page_seen)
        values (${s.institutionId}, ${st.campus_id}, ${s.userId}, ${st.today}::date, array[${s.sessionId}]::uuid[],
          ${p?.deviceId ?? null}, ${onWifi}, ${location}, ${distance}, ${accuracy}, ${p !== null})
        on conflict (institution_id, student_user_id, on_date) do update set
          last_seen = now(), count = phone_sightings.count + 1,
          session_ids = case when ${s.sessionId}::uuid = any(phone_sightings.session_ids) then phone_sightings.session_ids
                             else array_append(phone_sightings.session_ids, ${s.sessionId}::uuid) end,
          device_id = coalesce(excluded.device_id, phone_sightings.device_id),
          on_wifi = phone_sightings.on_wifi or excluded.on_wifi,
          page_seen = phone_sightings.page_seen or excluded.page_seen,
          distance_m = case when array_position(${RANK}, excluded.location) > array_position(${RANK}, phone_sightings.location)
                            then excluded.distance_m else phone_sightings.distance_m end,
          accuracy_m = case when array_position(${RANK}, excluded.location) > array_position(${RANK}, phone_sightings.location)
                            then excluded.accuracy_m else phone_sightings.accuracy_m end,
          location = case when array_position(${RANK}, excluded.location) > array_position(${RANK}, phone_sightings.location)
                          then excluded.location else phone_sightings.location end`);
      // Kept 90 days: older rows go when new ones are written (no scheduler exists).
      await tx.execute(
        sql`delete from phone_sightings where on_date < ${st.today}::date - ${KEEP_DAYS}::int`,
      );
      await evaluatePhoneAlerts(tx, s.institutionId, [s.userId]);
      return true;
    });
  }

  /** The Phones in school page: administrators see the school, class teachers their own class. */
  list(a: Actor, date: string | undefined, admin: boolean) {
    // The caller's own campus scope: a campus administrator sees only their campus.
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const day = date ?? (await todayFor(tx));
      const rows = (
        await tx.execute<{
          id: string;
          student_user_id: string;
          name: string;
          class_name: string | null;
          class_teacher: string | null;
          first_seen: string;
          last_seen: string;
          count: number;
          on_wifi: boolean;
          location: SeenLocation;
          distance_m: number | null;
          device_id: string | null;
          alerted_at: string | null;
          closed_as: string | null;
          present: boolean;
        }>(sql`
          select p.id, p.student_user_id, u.display_name as name, k.name as class_name, k.class_teacher_user_id as class_teacher,
            p.first_seen::text, p.last_seen::text, p.count, p.on_wifi, p.location, p.distance_m, p.device_id,
            p.alerted_at::text, p.closed_as,
            exists (select 1 from class_attendance a where a.student_user_id = p.student_user_id
                    and a.on_date = p.on_date and a.status in ('present', 'late')) as present
          from phone_sightings p join users u on u.id = p.student_user_id
          left join lateral (select c.name, c.class_teacher_user_id from class_enrolments e join classes c on c.id = e.class_id
               join academic_sessions y on y.id = e.session_id and y.is_current
               where e.student_user_id = p.student_user_id and e.status = 'enrolled' limit 1) k on true
          where p.on_date = ${day}::date
          order by p.alerted_at is null, p.first_seen`)
      ).rows;
      return rows
        .filter((r) => admin || r.class_teacher === a.userId)
        .map((r) => ({
          id: r.id,
          studentUserId: r.student_user_id,
          name: r.name,
          className: r.class_name,
          firstSeen: r.first_seen,
          lastSeen: r.last_seen,
          count: r.count,
          evidence: evidenceOf({
            onWifi: r.on_wifi,
            location: r.location,
            markedPresent: r.present,
          }),
          distanceM: r.distance_m,
          hasDevice: Boolean(r.device_id),
          status: r.closed_as ?? (r.alerted_at ? 'alerted' : 'seen'),
        }));
    });
  }

  /** "Phone collected" (class teacher of the student, or an administrator) or "School device" (administrators). */
  close(a: Actor, id: string, as: 'collected' | 'school_device', admin: boolean) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const [r] = (
        await tx.execute<{ device_id: string | null; class_teacher: string | null }>(sql`
          select p.device_id, (select c.class_teacher_user_id from class_enrolments e join classes c on c.id = e.class_id
              join academic_sessions y on y.id = e.session_id and y.is_current
              where e.student_user_id = p.student_user_id and e.status = 'enrolled' limit 1) as class_teacher
          from phone_sightings p where p.id = ${id}`)
      ).rows;
      if (!r || (!admin && (as === 'school_device' || r.class_teacher !== a.userId)))
        throw new AppError('RESOURCE_NOT_FOUND');
      if (as === 'school_device') {
        if (!r.device_id)
          throw new AppError('VALIDATION_FAILED', [
            {
              path: 'id',
              message: 'this sighting has no device id (the page has not reported yet)',
            },
          ]);
        await tx.execute(sql`
          insert into school_devices (institution_id, device_id, added_by)
          values (${a.institutionId}, ${r.device_id}, ${a.userId}) on conflict do nothing`);
      }
      await tx.execute(sql`
        update phone_sightings set closed_as = ${as}, closed_by = ${a.userId}, closed_at = now() where id = ${id}`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: as === 'collected' ? 'phone_alert.collected' : 'phone_alert.school_device',
        entityType: 'phone_sighting',
        entityId: id,
      });
    });
  }
}
