import { sql } from 'drizzle-orm';
import { CoursesService } from '../../modules/courses/application/courses.service.js';
import type { Actor } from '../authz/actor.js';
import { createDb } from './db.js';

/**
 * LOCAL DEVELOPMENT ONLY. Puts every active student into every course of the class they are in
 * this academic year, through CoursesService.addStudents (the course page's "Add selected").
 * Safe to run again: only the missing students are added.
 *   pnpm db:enrol-class-courses [owner-email]
 */
if (process.env.NODE_ENV === 'production')
  throw new Error('enrol-class-courses is for local development only');
const email = process.argv.find((a) => a.includes('@')) ?? 'demoschool@gmail.com';
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};

const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
const courses = new CoursesService(db);
try {
  // The organization, found by its owner's email (audited platform read, never created here).
  const orgs = await db.withPlatform(
    {
      actor: 'enrol-class-courses',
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
  if (orgs.length !== 1)
    throw new Error(`expected one organization owned by ${email}, found ${orgs.length}`);
  const org = orgs[0] as { id: string; slug: string; owner: string };

  // Per course: the active students of its class (current year) who are not in it yet.
  const todo = await db.withTenant(
    { tenantId: org.id, actorUserId: org.owner, campus: { orgLevel: true } },
    async (tx) =>
      (
        await tx.execute<{
          course_id: string;
          campus_id: string;
          course: string;
          class: string;
          ids: string[];
        }>(sql`
          select co.id as course_id, co.campus_id, co.name as course, cl.name as class,
                 array_agg(ce.student_user_id) as ids
          from courses co
          join classes cl on cl.id = co.class_id
          join class_enrolments ce on ce.class_id = co.class_id and ce.status = 'enrolled'
          join academic_sessions y on y.id = ce.session_id and y.is_current
          join memberships m on m.user_id = ce.student_user_id and m.status = 'active'
          where not exists (select 1 from enrollments e
                            where e.course_id = co.id and e.student_user_id = ce.student_user_id)
          group by co.id, co.campus_id, co.name, cl.name
          order by cl.name, co.name`)
      ).rows,
  );

  let added = 0;
  for (const c of todo) {
    // As the course page does it: inside the course's campus (enrolments take their campus from it).
    const actor: Actor = {
      institutionId: org.id,
      userId: org.owner,
      campus: { campusId: c.campus_id },
    };
    added += (await courses.addStudents(actor, c.course_id, c.ids)).added;
    console.log(`  ${c.class} · ${c.course}: +${c.ids.length}`);
  }
  console.log(`${org.slug}: added ${added} course places across ${todo.length} courses`);
} finally {
  await db.close();
}
