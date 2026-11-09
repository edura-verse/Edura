import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { Actor } from '../../people/application/people.service.js';
import { courses, enrollments } from '../infrastructure/schema.js';

/** Who is asking. `all` = may see and change every course (administrators); teachers see their own. */
export interface Scope extends Actor {
  all: boolean;
}

/** Loads a course the caller may use. Someone else's course is reported as not found. */
export async function assertCourse(tx: Tx, s: Scope, courseId: string) {
  const [c] = await tx
    .select({ id: courses.id, name: courses.name, teacher: courses.teacherUserId })
    .from(courses)
    .where(eq(courses.id, courseId));
  if (!c || (!s.all && c.teacher !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
  return c;
}

/** The class must exist in this organization (RLS hides other organizations' classes). */
async function assertClass(tx: Tx, classId: string) {
  const r = await tx.execute(sql`select 1 from classes where id = ${classId}`);
  if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
}

/** The person must be an active teacher (or owner) of this institution. */
export async function assertTeacher(tx: Tx, userId: string) {
  const r = await tx.execute(sql`
    select 1 from memberships m
    join membership_roles mr on mr.membership_id = m.id
    join roles ro on ro.id = mr.role_id and ro.institution_id = m.institution_id
    where m.user_id = ${userId} and m.status = 'active' and ro.key in ('teacher', 'owner')`);
  if (!r.rows.length) throw new AppError('COURSE_TEACHER_INVALID');
}

@Injectable()
export class CoursesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  list(s: Scope) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        code: string | null;
        teacher_user_id: string | null;
        teacher_name: string | null;
        class_id: string | null;
        class_name: string | null;
        students: number;
        campus_id: string;
      }>(sql`
        select c.id, c.campus_id, c.name, c.code, c.teacher_user_id, tu.display_name as teacher_name,
               c.class_id, cl.name as class_name,
               (select count(*)::int from enrollments e where e.course_id = c.id) as students
        from courses c left join users tu on tu.id = c.teacher_user_id
        left join classes cl on cl.id = c.class_id
        ${s.all ? sql`` : sql`where c.teacher_user_id = ${s.userId}`}
        order by c.name`);
      return r.rows.map((x) => ({
        id: x.id,
        name: x.name,
        code: x.code,
        teacherUserId: x.teacher_user_id,
        teacherName: x.teacher_name,
        classId: x.class_id,
        className: x.class_name,
        students: x.students,
        campusId: x.campus_id,
      }));
    });
  }

  create(
    a: Actor,
    input: { name: string; code?: string; classId: string; teacherUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      await assertClass(tx, input.classId);
      if (input.teacherUserId) await assertTeacher(tx, input.teacherUserId);
      const [row] = await tx
        .insert(courses)
        .values({
          institutionId: a.institutionId,
          name: input.name,
          code: input.code || null,
          classId: input.classId,
          teacherUserId: input.teacherUserId ?? null,
        })
        .returning({ id: courses.id });
      if (!row) throw new Error('course insert failed');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'course.created',
        entityType: 'course',
        entityId: row.id,
      });
      return { id: row.id };
    });
  }

  get(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const c = await assertCourse(tx, s, id);
      const [full] = (
        await tx.execute<{
          code: string | null;
          teacher_name: string | null;
          class_id: string | null;
          class_name: string | null;
        }>(sql`
          select c.code, tu.display_name as teacher_name, c.class_id, cl.name as class_name
          from courses c left join users tu on tu.id = c.teacher_user_id
          left join classes cl on cl.id = c.class_id where c.id = ${id}`)
      ).rows;
      const st = await tx.execute<{ user_id: string; name: string; username: string | null }>(sql`
        select e.student_user_id as user_id, u.display_name as name, li.username
        from enrollments e
        join users u on u.id = e.student_user_id
        left join login_identifiers li on li.institution_id = e.institution_id and li.user_id = e.student_user_id
        where e.course_id = ${id} order by u.display_name`);
      return {
        id: c.id,
        name: c.name,
        code: full?.code ?? null,
        teacherUserId: c.teacher,
        teacherName: full?.teacher_name ?? null,
        classId: full?.class_id ?? null,
        className: full?.class_name ?? null,
        students: st.rows.map((x) => ({ userId: x.user_id, name: x.name, username: x.username })),
      };
    });
  }

  update(
    a: Actor,
    id: string,
    input: { name?: string; code?: string | null; classId?: string; teacherUserId?: string | null },
  ) {
    return this.tenant(a, async (tx) => {
      await assertCourse(tx, { ...a, all: true }, id);
      if (input.classId) await assertClass(tx, input.classId);
      if (input.teacherUserId) await assertTeacher(tx, input.teacherUserId);
      const set: Partial<typeof courses.$inferInsert> = {};
      if (input.name !== undefined) set.name = input.name;
      if (input.code !== undefined) set.code = input.code || null;
      if (input.classId !== undefined) set.classId = input.classId;
      if (input.teacherUserId !== undefined) set.teacherUserId = input.teacherUserId;
      if (Object.keys(set).length) await tx.update(courses).set(set).where(eq(courses.id, id));
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'course.updated',
        entityType: 'course',
        entityId: id,
      });
    });
  }

  /** Active students not yet in this course (the picker on the course page). */
  availableStudents(a: Actor, courseId: string) {
    return this.tenant(a, async (tx) => {
      await assertCourse(tx, { ...a, all: true }, courseId);
      const r = await tx.execute<{ user_id: string; name: string; username: string | null }>(sql`
        select s.user_id, u.display_name as name, li.username
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        join users u on u.id = s.user_id
        left join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        where not exists (select 1 from enrollments e where e.course_id = ${courseId} and e.student_user_id = s.user_id)
        order by u.display_name`);
      return r.rows.map((x) => ({ userId: x.user_id, name: x.name, username: x.username }));
    });
  }

  addStudents(a: Actor, courseId: string, studentUserIds: string[]) {
    return this.tenant(a, async (tx) => {
      await assertCourse(tx, { ...a, all: true }, courseId);
      const ids = [...new Set(studentUserIds)];
      const active = await tx.execute<{ user_id: string }>(sql`
        select s.user_id from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        where s.user_id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})`);
      // Unpaid (pending) students cannot be placed in courses.
      if (active.rows.length !== ids.length) throw new AppError('STUDENT_NOT_ACTIVE');
      await tx
        .insert(enrollments)
        .values(
          ids.map((studentUserId) => ({ institutionId: a.institutionId, courseId, studentUserId })),
        )
        .onConflictDoNothing();
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'course.students_added',
        entityType: 'course',
        entityId: courseId,
        meta: { count: ids.length },
      });
      return { added: ids.length };
    });
  }

  /** Student-side: courses of the given students (own, or a guardian's children). */
  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        student_user_id: string;
        student_name: string;
        id: string;
        name: string;
        code: string | null;
        teacher_name: string | null;
      }>(sql`
        select e.student_user_id, su.display_name as student_name, c.id, c.name, c.code, tu.display_name as teacher_name
        from enrollments e
        join courses c on c.id = e.course_id
        join users su on su.id = e.student_user_id
        left join users tu on tu.id = c.teacher_user_id
        where e.student_user_id in (${sql.join(
          studentIds.map((i) => sql`${i}`),
          sql`, `,
        )})
        order by su.display_name, c.name`);
      return r.rows.map((x) => ({
        studentUserId: x.student_user_id,
        studentName: x.student_name,
        id: x.id,
        name: x.name,
        code: x.code,
        teacherName: x.teacher_name,
      }));
    });
  }
}
