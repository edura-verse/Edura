import { sql } from 'drizzle-orm';
import { TimetableService } from '../../modules/academics/application/timetable.service.js';
import { CoursesService } from '../../modules/courses/application/courses.service.js';
import type { Actor } from '../authz/actor.js';
import { createDb, type Db, type Tx } from './db.js';
import {
  CLASSES,
  DAYS,
  PERIODS,
  PLAN,
  SLOTS,
  SUBJECTS,
  type Sub,
  solveWeek,
  TEACHERS,
  validate,
} from './demo-timetable-plan.js';

/**
 * LOCAL DEVELOPMENT ONLY. Stores the demo school's weekly timetable (demo-timetable-plan.ts) in
 * the organization owned by one email, through the app's own services and row-level security.
 * Safe to run again: everything is matched first and only what is missing or different is
 * written. Every write is in ONE transaction, so a failure saves nothing.
 *   pnpm db:seed-timetable [owner-email] [--dry-run]
 */
if (process.env.NODE_ENV === 'production')
  throw new Error('seed-demo-timetable is for local development only');
const email = process.argv.find((a) => a.includes('@')) ?? 'demoschool@gmail.com';
const dry = process.argv.includes('--dry-run');
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};
const fail = (msg: string): never => {
  throw new Error(`STOPPED, nothing saved: ${msg}`);
};

// 1. Plan first: an invalid schedule is never written.
const { lessons, unmatched } = solveWeek();
const problems = validate(lessons);
if (unmatched || problems.length) fail(`the plan is not valid:\n  ${problems.join('\n  ')}`);

const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
class DryRun extends Error {}
try {
  // 2. The organization: found by its owner's email (a cross-organization lookup, so it goes
  // through the audited platform connection, read only). Never created here.
  const orgs = await db.withPlatform(
    {
      actor: 'seed-demo-timetable',
      action: 'dev.find_org_by_owner',
      reason: `local dev: find the organization owned by ${email}`,
    },
    async (tx) =>
      (
        await tx.execute<{ id: string; slug: string; owner: string }>(sql`
          select i.id, i.slug, u.id as owner from users u
          join memberships m on m.user_id = u.id
          join membership_roles mr on mr.membership_id = m.id
          join roles r on r.id = mr.role_id and r.key = 'owner'
          join institutions i on i.id = m.institution_id
          where lower(u.email) = lower(${email})`)
      ).rows,
  );
  if (orgs.length !== 1) fail(`expected one organization owned by ${email}, found ${orgs.length}`);
  const org = orgs[0] as { id: string; slug: string; owner: string };
  const atOrg: Actor = { institutionId: org.id, userId: org.owner, campus: { orgLevel: true } };

  // 3. Everything else as that organization only (row-level security on), in one transaction.
  const report = await db.withTenant(
    { tenantId: org.id, actorUserId: org.owner, campus: { orgLevel: true } },
    async (tx) => {
      // The services run inside this same transaction, each with its own scope.
      const inTx = {
        withTenant: async <T>(ctx: Parameters<Db['withTenant']>[0], fn: (t: Tx) => Promise<T>) => {
          if (ctx.tenantId !== org.id) fail('a service asked for another organization');
          const campusId = 'campusId' in ctx.campus ? ctx.campus.campusId : '';
          const orgLevel = 'orgLevel' in ctx.campus ? 'on' : '';
          await tx.execute(
            sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.actorUserId ?? ''}, true), set_config('app.campus_id', ${campusId}, true), set_config('app.org_level', ${orgLevel}, true)`,
          );
          return fn(tx);
        },
      } as unknown as Db;
      const courseSvc = new CoursesService(inTx);
      const ttSvc = new TimetableService(inTx);
      const rows = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
        (await tx.execute<T>(q)).rows;
      const r: Record<string, unknown> = { organization: org };

      // School settings.
      const [st] = await rows<{ display_name: string | null; timezone: string }>(
        sql`select display_name, timezone from institution_settings`,
      );
      await tx.execute(
        sql`update institution_settings set display_name = 'Ilmiya Public School & College', timezone = 'Asia/Karachi', working_days = '{1,2,3,4,5,6}'`,
      );
      r.settings = { before: st, after: 'Ilmiya Public School & College, Asia/Karachi, Mon-Sat' };

      // The one active campus.
      const campuses = await rows<{ id: string; name: string }>(
        sql`select id, name from campuses where status = 'active'`,
      );
      if (campuses.length !== 1)
        fail(`expected one active campus, found ${campuses.length}: say which one to use`);
      const campus = campuses[0] as { id: string; name: string };
      const atCampus: Actor = { ...atOrg, campus: { campusId: campus.id } };

      // The current academic year (reused; its name is set to 2026-27).
      const years = await rows<{ id: string; name: string }>(
        sql`select id, name from academic_sessions where is_current and (campus_id = ${campus.id} or campus_id is null) order by campus_id nulls last`,
      );
      const year = years[0] ?? fail('no current academic year: create one first');
      if (year.name !== 'Session 2026-27')
        await tx.execute(
          sql`update academic_sessions set name = 'Session 2026-27' where id = ${year.id}`,
        );
      r.session = { id: year.id, before: year.name, after: 'Session 2026-27' };

      // Classes (section A), matched by the names the school already uses.
      const cls = await rows<{ id: string; name: string; section: string }>(sql`
        select cl.id, cl.name, s.name as section from classes cl join sections s on s.id = cl.section_id
        where cl.session_id = ${year.id} and lower(s.name) in ('a', 'section a')`);
      const classId = new Map<string, string>();
      const classUsed: string[] = [];
      for (const c of CLASSES) {
        const hit = cls.filter((x) => c.aka.some((n) => n.toLowerCase() === x.name.toLowerCase()));
        if (hit.length !== 1)
          fail(`class "${c.name}" (as ${c.aka.join('/')}) found ${hit.length} times in section A`);
        classId.set(c.name, (hit[0] as { id: string }).id);
        classUsed.push(`${c.name} = ${(hit[0] as { name: string }).name}`);
      }
      r.classes = { reused: classUsed.length, created: 0, mapping: classUsed };

      // Teachers, matched by name among active teachers.
      const staff = await rows<{ user_id: string; name: string; employee_id: string | null }>(sql`
        select distinct m.user_id, u.display_name as name, p.employee_id from memberships m
        join users u on u.id = m.user_id
        join membership_roles mr on mr.membership_id = m.id
        join roles ro on ro.id = mr.role_id and ro.key = 'teacher'
        left join staff_profiles p on p.user_id = m.user_id
        where m.status = 'active'`);
      const teacherId = new Map<string, string>();
      const teacherMap: string[] = [];
      for (const [code, name] of TEACHERS) {
        const hit = staff.filter((s) => s.name.trim().toLowerCase() === name.toLowerCase());
        if (hit.length !== 1) fail(`teacher ${code} ${name} found ${hit.length} times`);
        const t = hit[0] as { user_id: string; employee_id: string | null };
        teacherId.set(code, t.user_id);
        teacherMap.push(`${code} = ${name} (${t.employee_id})`);
      }
      r.teachers = { reused: teacherMap.length, created: 0, mapping: teacherMap };

      // Courses: one per class and subject; the missing ones are made the app's own way.
      const loadCourses = () =>
        rows<{ id: string; name: string; class_id: string }>(
          sql`select id, name, class_id from courses where class_id is not null`,
        );
      let courses = await loadCourses();
      const courseOf = (sub: Sub, cid: string) =>
        courses.find(
          (c) => c.class_id === cid && c.name.toLowerCase() === SUBJECTS[sub].name.toLowerCase(),
        );
      const missing = new Map<Sub, string[]>();
      const needed = new Set<string>();
      for (const c of CLASSES) {
        const cid = classId.get(c.name) as string;
        for (const sub of new Set((PLAN[c.name] ?? []).flat())) {
          needed.add(`${cid}|${sub}`);
          if (!courseOf(sub, cid)) missing.set(sub, [...(missing.get(sub) ?? []), cid]);
        }
      }
      const created: string[] = [];
      let madeCourses = 0;
      for (const [sub, cids] of missing) {
        const same = courses.find((c) => c.name.toLowerCase() === SUBJECTS[sub].name.toLowerCase());
        const out = same
          ? await courseSvc.addClasses(atOrg, same.id, cids)
          : await courseSvc.create(atOrg, {
              name: SUBJECTS[sub].name,
              code: SUBJECTS[sub].code,
              classIds: cids,
            });
        madeCourses += out.ids.length;
        created.push(`${SUBJECTS[sub].name} x${out.ids.length}`);
      }
      courses = await loadCourses();
      r.courses = { needed: needed.size, reused: needed.size - madeCourses, created };

      // The day's slots for this campus: reused when the same, refused when they would clash.
      const existing = await rows<{
        id: string;
        name: string;
        starts_at: string;
        ends_at: string;
        period_no: number;
      }>(
        sql`select id, name, to_char(starts_at, 'HH24:MI') as starts_at, to_char(ends_at, 'HH24:MI') as ends_at, period_no
            from timetable_periods where campus_id = ${campus.id} or campus_id is null`,
      );
      const slotId: string[] = [];
      let slotsMade = 0;
      for (const [i, s] of SLOTS.entries()) {
        const same = existing.find(
          (p) => p.name === s.name && p.starts_at === s.starts && p.ends_at === s.ends,
        );
        if (same) {
          slotId.push(same.id);
          continue;
        }
        const clash = existing.find(
          (p) => p.period_no === i + 1 || (p.starts_at < s.ends && p.ends_at > s.starts),
        );
        if (clash)
          fail(
            `existing period "${clash.name}" ${clash.starts_at}-${clash.ends_at} is in the way of ${s.name}: approve changing it first`,
          );
        const made = await ttSvc.createPeriod(atCampus, {
          periodNo: i + 1,
          name: s.name,
          startsAt: s.starts,
          endsAt: s.ends,
          isBreak: !s.teaching,
        });
        slotId.push(made.id);
        slotsMade++;
      }
      const teachingSlot = SLOTS.flatMap((s, i) => (s.teaching ? [slotId[i] as string] : []));
      if (teachingSlot.length !== PERIODS) fail('expected seven teaching periods');
      r.periods = { reused: SLOTS.length - slotsMade, created: slotsMade };

      // Lessons: unchanged ones are left alone; the rest set through the timetable service.
      const before = await rows<{ k: string; subject: string; teacher: string | null }>(sql`
        select e.class_id || '|' || e.day || '|' || e.period_id as k, lower(s.name) as subject, e.teacher_user_id as teacher
        from timetable_entries e join subjects s on s.id = e.subject_id`);
      const had = new Map(before.map((b) => [b.k, b]));
      let inserted = 0;
      let updated = 0;
      let unchanged = 0;
      for (const l of lessons) {
        const cid = classId.get(l.cls) as string;
        const pid = teachingSlot[l.period] as string;
        const tid = teacherId.get(l.teacher) as string;
        const course = courseOf(l.sub, cid) ?? fail(`no course ${l.sub} for ${l.cls}`);
        const old = had.get(`${cid}|${l.day + 1}|${pid}`);
        if (old && old.subject === SUBJECTS[l.sub].name.toLowerCase() && old.teacher === tid) {
          unchanged++;
          continue;
        }
        await ttSvc.setEntry(atOrg, {
          courseId: course.id,
          day: l.day + 1,
          periodId: pid,
          teacherUserId: tid,
        });
        if (old) updated++;
        else inserted++;
      }
      r.lessons = { total: lessons.length, inserted, updated, unchanged };

      // Checks on what is now stored (inside the same transaction, before it commits).
      const [chk] = await rows<{
        entries: number;
        other_org: number;
        teacher_clash: number;
        class_clash: number;
        slots_per_class_day: string;
      }>(sql`
        with e as (select * from timetable_entries where period_id in (${sql.join(
          teachingSlot.map((p) => sql`${p}`),
          sql`, `,
        )}))
        select (select count(*)::int from e) as entries,
          (select count(*)::int from e where institution_id <> ${org.id}) as other_org,
          (select count(*)::int from (select teacher_user_id, day, period_id from e where teacher_user_id is not null group by 1,2,3 having count(*) > 1) x) as teacher_clash,
          (select count(*)::int from (select class_id, day, period_id from e group by 1,2,3 having count(*) > 1) x) as class_clash,
          (select string_agg(distinct n::text, ',') from (select count(*) as n from e group by class_id, day) x) as slots_per_class_day`);
      r.checks = chk;
      if (
        chk?.entries !== CLASSES.length * DAYS.length * PERIODS ||
        chk.other_org ||
        chk.teacher_clash ||
        chk.class_clash ||
        chk.slots_per_class_day !== String(PERIODS)
      )
        fail(`stored timetable failed its checks: ${JSON.stringify(chk)}`);
      if (dry) throw new DryRun(JSON.stringify(r));
      return r;
    },
  );
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nSAVED: ${org.slug} timetable stored and checked.`);
} catch (e) {
  if (e instanceof DryRun) {
    console.log(JSON.stringify(JSON.parse(e.message), null, 2));
    console.log('\nDRY RUN: everything ran and was checked, then rolled back. Nothing saved.');
  } else {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
} finally {
  await db.close();
}
