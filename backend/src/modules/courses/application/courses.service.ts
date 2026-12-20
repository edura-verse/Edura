import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { Actor } from '../../people/application/people.service.js';
import { courses, enrollments } from '../infrastructure/schema.js';

/**
 * A short tag for a class in a course code: "Play Group (PG)" -> PG, "Grade 10" -> G10,
 * "Class 5-A" -> C5A, "Prep" -> PREP. Words of letters shorten to their initial; words with
 * digits stay whole. A section (added when two chosen classes share a name) is kept if short
 * ("A") or shortened to its initial ("Primary" -> P).
 */
export function classTag(cls: string, section: string) {
  const clean = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const paren = cls.match(/\(([^)]+)\)/)?.[1];
  const words = cls
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const tag =
    paren ??
    (words.length === 1
      ? (words[0] ?? '').slice(0, 4)
      : words.map((w) => (/^[A-Za-z]+$/.test(w) ? w[0] : w)).join(''));
  const sec = clean(section);
  return clean(tag) + (sec.length <= 3 ? sec : sec[0]) || 'C';
}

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
        section_name: string | null;
        students: number;
        campus_id: string;
      }>(sql`
        select c.id, c.campus_id, c.name, c.code, c.teacher_user_id, tu.display_name as teacher_name,
               c.class_id, cl.name as class_name, sec.name as section_name,
               (select count(*)::int from enrollments e where e.course_id = c.id) as students
        from courses c left join users tu on tu.id = c.teacher_user_id
        left join classes cl on cl.id = c.class_id
        left join sections sec on sec.id = cl.section_id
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
        sectionName: x.section_name,
        students: x.students,
        campusId: x.campus_id,
      }));
    });
  }

  /**
   * Creates the course for each chosen class: one course row per class, each with its own
   * students and (set in the timetable) teacher. A class that already has a course of this name is
   * skipped and named. With several classes each code gets the class's tag (ENG -> ENG-G1).
   */
  create(
    a: Actor,
    input: { name: string; code?: string; classIds: string[]; teacherUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.teacherUserId) await assertTeacher(tx, input.teacherUserId);
      const r = await this.addToClasses(tx, a, input);
      return { id: r.ids[0] ?? null, ...r };
    });
  }

  /** "Add to more classes": the same course (name and code) for other classes. */
  addClasses(a: Actor, courseId: string, classIds: string[]) {
    return this.tenant(a, async (tx) => {
      await assertCourse(tx, { ...a, all: true }, courseId);
      const [c] = (
        await tx.execute<{ name: string; code: string | null; cls: string | null }>(sql`
          select c.name, c.code, cl.name as cls from courses c left join classes cl on cl.id = c.class_id
          where c.id = ${courseId}`)
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      // "ENG-G1" taught to Grade 1 copies as "ENG", so the new ones read ENG-G2, not ENG-G1-G2.
      const own = c.cls ? `-${classTag(c.cls, '')}` : '';
      const base =
        c.code && own && c.code.toUpperCase().endsWith(own) ? c.code.slice(0, -own.length) : c.code;
      return this.addToClasses(tx, a, { name: c.name, code: base, classIds, tagCodes: true });
    });
  }

  private async addToClasses(
    tx: Tx,
    a: Actor,
    input: {
      name: string;
      code?: string | null;
      classIds: string[];
      teacherUserId?: string;
      tagCodes?: boolean;
    },
  ) {
    const ids = [...new Set(input.classIds)];
    const found = (
      await tx.execute<{ id: string; name: string; section: string; campus_id: string }>(sql`
        select cl.id, cl.name, s.name as section, cl.campus_id
        from classes cl join sections s on s.id = cl.section_id
        where cl.id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})`)
    ).rows;
    if (found.length !== ids.length) throw new AppError('RESOURCE_NOT_FOUND');
    const rows = ids.map((i) => found.find((f) => f.id === i) as (typeof found)[number]);
    // A class's tag; the section is added only where two chosen classes share a name.
    const plain = rows.map((r) => classTag(r.name, ''));
    const tagOf = (i: number) =>
      plain.filter((t) => t === plain[i]).length > 1
        ? classTag(rows[i]?.name ?? '', rows[i]?.section ?? '')
        : plain[i];
    const tagged = input.tagCodes || rows.length > 1;
    const out = { ids: [] as string[], skipped: [] as string[] };
    for (const [i, r] of rows.entries()) {
      const dup = await tx.execute(
        sql`select 1 from courses where class_id = ${r.id} and lower(name) = lower(${input.name})`,
      );
      if (dup.rows.length) {
        out.skipped.push(`${r.name} · ${r.section}`);
        continue;
      }
      let code = input.code || null;
      if (code && tagged) {
        const base = `${code}-${tagOf(i)}`;
        code = base;
        for (let n = 2; ; n++) {
          const taken = await tx.execute(
            sql`select 1 from courses where campus_id = ${r.campus_id} and lower(code) = lower(${code})`,
          );
          if (!taken.rows.length) break;
          code = `${base}-${n}`;
        }
      }
      const [row] = await tx
        .insert(courses)
        .values({
          institutionId: a.institutionId,
          campusId: r.campus_id,
          name: input.name,
          code,
          classId: r.id,
          teacherUserId: input.teacherUserId ?? null,
        })
        .returning({ id: courses.id });
      if (!row) throw new Error('course insert failed');
      out.ids.push(row.id);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'course.created',
        entityType: 'course',
        entityId: row.id,
      });
    }
    return out;
  }

  get(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const c = await assertCourse(tx, s, id);
      const [full] = (
        await tx.execute<{
          code: string | null;
          subject_id: string | null;
          teacher_name: string | null;
          class_id: string | null;
          class_name: string | null;
        }>(sql`
          select c.code, c.subject_id, tu.display_name as teacher_name, c.class_id, cl.name as class_name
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
        subjectId: full?.subject_id ?? null,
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
      if (input.classId) {
        await assertClass(tx, input.classId);
        // A course stays in its campus, so its class must be one of that campus's classes.
        const same = await tx.execute(sql`
          select 1 from classes cl join courses c on c.campus_id = cl.campus_id
          where cl.id = ${input.classId} and c.id = ${id}`);
        if (!same.rows.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'classId', message: 'choose a class from the course’s own campus' },
          ]);
      }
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

  /**
   * "Use these courses in other campuses": copies every course of one campus (name, code and
   * class) into each chosen campus. A course goes to the class with the same section and name in
   * that campus's current year; courses whose class is missing there are skipped and named.
   * Teachers are not copied: they are reassigned per campus. Running it twice adds nothing.
   * Organization level only, where every campus is visible.
   */
  copyToCampuses(a: Actor, input: { fromCampusId: string; toCampusIds: string[] }) {
    if ('campusId' in a.campus) throw new AppError('CAMPUS_NOT_ALLOWED');
    return this.tenant(a, async (tx) => {
      const src = (
        await tx.execute<{ name: string; code: string | null; section: string; class: string }>(sql`
          select c.name, c.code, s.name as section, cl.name as class
          from courses c join classes cl on cl.id = c.class_id join sections s on s.id = cl.section_id
          where c.campus_id = ${input.fromCampusId} order by c.name`)
      ).rows;
      const done: { campusId: string; copied: number; existing: number; skipped: string[] }[] = [];
      for (const campusId of input.toCampusIds) {
        if (campusId === input.fromCampusId) continue;
        const targets = (
          await tx.execute<{ id: string; section: string; class: string }>(sql`
            select cl.id, s.name as section, cl.name as class
            from classes cl join sections s on s.id = cl.section_id
            where cl.campus_id = ${campusId} and cl.session_id = (
              select id from academic_sessions where is_current and (campus_id = ${campusId} or campus_id is null)
              order by campus_id nulls last limit 1)`)
        ).rows;
        const have = new Set(
          (
            await tx.execute<{ k: string }>(
              sql`select lower(name) || '|' || class_id as k from courses where campus_id = ${campusId}`,
            )
          ).rows.map((r) => r.k),
        );
        const out = { campusId, copied: 0, existing: 0, skipped: [] as string[] };
        for (const c of src) {
          const cls = targets.find((t) => t.section === c.section && t.class === c.class);
          if (!cls) {
            out.skipped.push(`${c.name} (${c.class})`);
            continue;
          }
          if (have.has(`${c.name.toLowerCase()}|${cls.id}`)) {
            out.existing++;
            continue;
          }
          await tx.insert(courses).values({
            institutionId: a.institutionId,
            campusId,
            name: c.name,
            code: c.code,
            classId: cls.id,
            teacherUserId: null,
          });
          have.add(`${c.name.toLowerCase()}|${cls.id}`);
          out.copied++;
        }
        done.push(out);
      }
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'course.copied_to_campuses',
        entityType: 'campus',
        entityId: input.fromCampusId,
        meta: { to: input.toCampusIds, copied: done.reduce((n, d) => n + d.copied, 0) },
      });
      return done;
    });
  }

  /** Every active student, flagged when already in this course (the picker on the course page). */
  availableStudents(a: Actor, courseId: string) {
    return this.tenant(a, async (tx) => {
      await assertCourse(tx, { ...a, all: true }, courseId);
      const r = await tx.execute<{
        user_id: string;
        name: string;
        username: string | null;
        class_id: string | null;
        class_name: string | null;
        section_name: string | null;
        gender: string | null;
        in_course: boolean;
      }>(sql`
        select s.user_id, u.display_name as name, li.username, s.gender, k.class_id, k.class_name, k.section_name,
          exists (select 1 from enrollments e where e.course_id = ${courseId} and e.student_user_id = s.user_id) as in_course
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        join users u on u.id = s.user_id
        left join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        left join lateral (
          select ce.class_id, cl.name as class_name, sec.name as section_name from class_enrolments ce
          join academic_sessions y on y.id = ce.session_id and y.is_current
          join classes cl on cl.id = ce.class_id
          left join sections sec on sec.id = cl.section_id
          where ce.student_user_id = s.user_id and ce.status = 'enrolled'
          limit 1) k on true
        order by u.display_name`);
      return r.rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        username: x.username,
        classId: x.class_id,
        className: x.class_name,
        sectionName: x.section_name,
        gender: x.gender,
        inCourse: x.in_course,
      }));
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
