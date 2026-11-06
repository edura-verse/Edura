import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertTeacher } from '../../courses/application/courses.service.js';
import {
  academicSessions,
  classEnrolments,
  classes,
  classSubjects,
  institutionSettings,
  rooms,
  sections,
  subjects,
  terms,
} from '../infrastructure/schema.js';

const inList = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Today in the institution's own time zone (falls back to Pakistan time). */
export async function todayFor(tx: Tx): Promise<string> {
  const r = await tx.execute<{ d: string }>(sql`
    select (now() at time zone coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi'))::date::text as d`);
  return r.rows[0]?.d as string;
}

export async function currentSessionId(tx: Tx): Promise<string> {
  const [s] = await tx
    .select({ id: academicSessions.id })
    .from(academicSessions)
    .where(eq(academicSessions.isCurrent, true));
  if (!s) throw new AppError('ACADEMICS_NO_CURRENT_SESSION');
  return s.id;
}

@Injectable()
export class AcademicsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  // ── Settings ───────────────────────────────────────────────────────────
  getSettings(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx.select().from(institutionSettings);
      const legal = (
        await tx.execute<{ legal_name: string; slug: string; type: string }>(
          sql`select legal_name, slug, type from institutions where id = ${a.institutionId}`,
        )
      ).rows[0];
      return {
        legalName: legal?.legal_name ?? '',
        slug: legal?.slug ?? '',
        type: legal?.type ?? 'school',
        displayName: row?.displayName ?? null,
        address: row?.address ?? null,
        phone: row?.phone ?? null,
        email: row?.email ?? null,
        timezone: row?.timezone ?? 'Asia/Karachi',
        currency: row?.currency ?? 'PKR',
        locale: row?.locale ?? 'en',
        brandColor: row?.brandColor ?? null,
        passingPercent: row?.passingPercent ?? 40,
        workingDays: row?.workingDays ?? [1, 2, 3, 4, 5, 6],
        configured: Boolean(row),
      };
    });
  }

  updateSettings(a: Actor, input: Partial<typeof institutionSettings.$inferInsert>) {
    return this.tenant(a, async (tx) => {
      const values = { ...input, institutionId: a.institutionId, updatedAt: new Date() };
      await tx
        .insert(institutionSettings)
        .values(values)
        .onConflictDoUpdate({ target: institutionSettings.institutionId, set: values });
      await this.audit(tx, a, 'settings.updated', 'institution_settings', a.institutionId, {
        fields: Object.keys(input),
      });
    });
  }

  // ── Academic periods ───────────────────────────────────────────────────
  listSessions(a: Actor) {
    return this.tenant(a, async (tx) => {
      const ss = await tx.select().from(academicSessions).orderBy(sql`starts_on desc`);
      const ts = await tx.select().from(terms).orderBy(terms.startsOn);
      return ss.map((s) => ({ ...s, terms: ts.filter((t) => t.sessionId === s.id) }));
    });
  }

  createSession(
    a: Actor,
    input: { name: string; startsOn: string; endsOn: string; isCurrent?: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      const first =
        (await tx.select({ id: academicSessions.id }).from(academicSessions).limit(1)).length === 0;
      const makeCurrent = input.isCurrent || first; // the first session is the current one
      if (makeCurrent)
        await tx
          .update(academicSessions)
          .set({ isCurrent: false })
          .where(eq(academicSessions.isCurrent, true));
      const [row] = await tx
        .insert(academicSessions)
        .values({
          institutionId: a.institutionId,
          name: input.name,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          isCurrent: makeCurrent,
        })
        .returning({ id: academicSessions.id });
      await this.audit(tx, a, 'session.created', 'academic_session', row?.id);
      return { id: row?.id as string };
    });
  }

  setCurrentSession(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await tx
        .update(academicSessions)
        .set({ isCurrent: false })
        .where(eq(academicSessions.isCurrent, true));
      const r = await tx
        .update(academicSessions)
        .set({ isCurrent: true })
        .where(eq(academicSessions.id, id))
        .returning({ id: academicSessions.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'session.set_current', 'academic_session', id);
    });
  }

  createTerm(
    a: Actor,
    input: {
      sessionId: string;
      name: string;
      startsOn: string;
      endsOn: string;
      isCurrent?: boolean;
    },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.isCurrent)
        await tx.update(terms).set({ isCurrent: false }).where(eq(terms.isCurrent, true));
      const [row] = await tx
        .insert(terms)
        .values({ institutionId: a.institutionId, ...input, isCurrent: input.isCurrent ?? false })
        .returning({ id: terms.id });
      await this.audit(tx, a, 'term.created', 'term', row?.id);
      return { id: row?.id as string };
    });
  }

  setCurrentTerm(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await tx.update(terms).set({ isCurrent: false }).where(eq(terms.isCurrent, true));
      const r = await tx
        .update(terms)
        .set({ isCurrent: true })
        .where(eq(terms.id, id))
        .returning({ id: terms.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'term.set_current', 'term', id);
    });
  }

  // ── Sections, classes, subjects, rooms ─────────────────────────────────
  listSections(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{ id: string; name: string; sort_order: number; classes: number }>(sql`
          select s.id, s.name, s.sort_order, (select count(*)::int from classes c where c.section_id = s.id) as classes
          from sections s order by s.sort_order, s.name`)
      ).rows.map((x) => ({ id: x.id, name: x.name, sortOrder: x.sort_order, classes: x.classes })),
    );
  }

  createSection(a: Actor, input: { name: string; sortOrder?: number }) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(sections)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: sections.id });
      await this.audit(tx, a, 'section.created', 'section', row?.id);
      return { id: row?.id as string };
    });
  }

  deleteSection(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.delete(sections).where(eq(sections.id, id)).returning({ id: sections.id }); // FK blocks it while classes exist
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'section.deleted', 'section', id);
    });
  }

  listClasses(a: Actor) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        section_id: string;
        section_name: string;
        capacity: number | null;
        teacher_id: string | null;
        teacher_name: string | null;
        students: number;
        subjects: number;
      }>(sql`
        select c.id, c.name, c.section_id, s.name as section_name, c.capacity,
               c.class_teacher_user_id as teacher_id, u.display_name as teacher_name,
               (select count(*)::int from class_enrolments e join academic_sessions x on x.id = e.session_id
                  where e.class_id = c.id and x.is_current and e.status = 'enrolled') as students,
               (select count(*)::int from class_subjects cs where cs.class_id = c.id) as subjects
        from classes c join sections s on s.id = c.section_id
        left join users u on u.id = c.class_teacher_user_id
        order by s.sort_order, s.name, c.name`);
      return r.rows.map((x) => ({
        id: x.id,
        name: x.name,
        sectionId: x.section_id,
        sectionName: x.section_name,
        capacity: x.capacity,
        classTeacherUserId: x.teacher_id,
        classTeacherName: x.teacher_name,
        students: x.students,
        subjects: x.subjects,
      }));
    });
  }

  createClass(
    a: Actor,
    input: { sectionId: string; name: string; capacity?: number; classTeacherUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.classTeacherUserId) await assertTeacher(tx, input.classTeacherUserId);
      const [row] = await tx
        .insert(classes)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: classes.id });
      await this.audit(tx, a, 'class.created', 'class', row?.id);
      return { id: row?.id as string };
    });
  }

  updateClass(
    a: Actor,
    id: string,
    input: { name?: string; capacity?: number | null; classTeacherUserId?: string | null },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.classTeacherUserId) await assertTeacher(tx, input.classTeacherUserId);
      if (!Object.keys(input).length) return;
      const r = await tx
        .update(classes)
        .set(input)
        .where(eq(classes.id, id))
        .returning({ id: classes.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'class.updated', 'class', id);
    });
  }

  classDetail(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [c] = await this.classRows(tx, id);
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      const st = await tx.execute<{
        user_id: string;
        name: string;
        roll_no: string | null;
        username: string | null;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, e.roll_no, li.username
        from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
        join users u on u.id = e.student_user_id
        left join login_identifiers li on li.institution_id = e.institution_id and li.user_id = e.student_user_id
        where e.class_id = ${id} and e.status = 'enrolled'
        order by nullif(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`);
      const sub = await tx.execute<{
        subject_id: string;
        subject: string;
        code: string | null;
        teacher_id: string | null;
        teacher: string | null;
      }>(sql`
        select cs.subject_id, s.name as subject, s.code, cs.teacher_user_id as teacher_id, u.display_name as teacher
        from class_subjects cs join subjects s on s.id = cs.subject_id
        left join users u on u.id = cs.teacher_user_id where cs.class_id = ${id} order by s.name`);
      return {
        ...c,
        students: st.rows.map((x) => ({
          userId: x.user_id,
          name: x.name,
          rollNo: x.roll_no,
          username: x.username,
        })),
        subjects: sub.rows.map((x) => ({
          subjectId: x.subject_id,
          name: x.subject,
          code: x.code,
          teacherUserId: x.teacher_id,
          teacherName: x.teacher,
        })),
      };
    });
  }

  private async classRows(tx: Tx, id: string) {
    const r = await tx.execute<{
      id: string;
      name: string;
      section_name: string;
      capacity: number | null;
      teacher_id: string | null;
      teacher_name: string | null;
    }>(sql`
      select c.id, c.name, s.name as section_name, c.capacity, c.class_teacher_user_id as teacher_id, u.display_name as teacher_name
      from classes c join sections s on s.id = c.section_id left join users u on u.id = c.class_teacher_user_id where c.id = ${id}`);
    return r.rows.map((x) => ({
      id: x.id,
      name: x.name,
      sectionName: x.section_name,
      capacity: x.capacity,
      classTeacherUserId: x.teacher_id,
      classTeacherName: x.teacher_name,
    }));
  }

  listSubjects(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            name: string;
            code: string | null;
            category: string | null;
            description: string | null;
            active: boolean;
            classes: number;
          }>(sql`
          select s.id, s.name, s.code, s.category, s.description, s.active,
                 (select count(*)::int from class_subjects cs where cs.subject_id = s.id) as classes
          from subjects s order by s.name`)
        ).rows,
    );
  }

  createSubject(
    a: Actor,
    input: { name: string; code?: string; category?: string; description?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(subjects)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: subjects.id });
      await this.audit(tx, a, 'subject.created', 'subject', row?.id);
      return { id: row?.id as string };
    });
  }

  updateSubject(
    a: Actor,
    id: string,
    input: {
      name?: string;
      code?: string | null;
      category?: string | null;
      description?: string | null;
      active?: boolean;
    },
  ) {
    return this.tenant(a, async (tx) => {
      if (!Object.keys(input).length) return;
      const r = await tx
        .update(subjects)
        .set(input)
        .where(eq(subjects.id, id))
        .returning({ id: subjects.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'subject.updated', 'subject', id);
    });
  }

  /** Offer a subject to a class (and set who teaches it). Offering it again changes the teacher. */
  assignSubject(a: Actor, classId: string, subjectId: string, teacherUserId?: string | null) {
    return this.tenant(a, async (tx) => {
      if (teacherUserId) await assertTeacher(tx, teacherUserId);
      const row = {
        institutionId: a.institutionId,
        classId,
        subjectId,
        teacherUserId: teacherUserId ?? null,
      };
      await tx
        .insert(classSubjects)
        .values(row)
        .onConflictDoUpdate({
          target: [classSubjects.classId, classSubjects.subjectId],
          set: { teacherUserId: row.teacherUserId },
        });
      await this.audit(tx, a, 'class.subject_assigned', 'class', classId, {
        subjectId,
        teacherUserId,
      });
    });
  }

  unassignSubject(a: Actor, classId: string, subjectId: string) {
    return this.tenant(a, async (tx) => {
      await tx
        .delete(classSubjects)
        .where(and(eq(classSubjects.classId, classId), eq(classSubjects.subjectId, subjectId)));
      await this.audit(tx, a, 'class.subject_removed', 'class', classId, { subjectId });
    });
  }

  listRooms(a: Actor) {
    return this.tenant(a, (tx) =>
      tx
        .select({ id: rooms.id, name: rooms.name, capacity: rooms.capacity })
        .from(rooms)
        .orderBy(rooms.name),
    );
  }

  createRoom(a: Actor, input: { name: string; capacity?: number }) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(rooms)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: rooms.id });
      await this.audit(tx, a, 'room.created', 'room', row?.id);
      return { id: row?.id as string };
    });
  }

  // ── Class enrolment (current session) ──────────────────────────────────
  /** Active students with no class yet in the current session. */
  unassignedStudents(a: Actor) {
    return this.tenant(a, async (tx) => {
      const sid = await currentSessionId(tx);
      const r = await tx.execute<{ user_id: string; name: string }>(sql`
        select s.user_id, u.display_name as name from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        join users u on u.id = s.user_id
        where not exists (select 1 from class_enrolments e where e.session_id = ${sid} and e.student_user_id = s.user_id)
        order by u.display_name`);
      return r.rows.map((x) => ({ userId: x.user_id, name: x.name }));
    });
  }

  enrol(a: Actor, classId: string, studentUserIds: string[], sessionId?: string) {
    return this.tenant(a, async (tx) => {
      const r = await enrolInTx(
        tx,
        a,
        classId,
        [...new Set(studentUserIds)],
        sessionId ?? (await currentSessionId(tx)),
      );
      await this.audit(tx, a, 'class.students_enrolled', 'class', classId, r);
      return r;
    });
  }

  removeFromClass(a: Actor, classId: string, studentUserId: string) {
    return this.tenant(a, async (tx) => {
      const sid = await currentSessionId(tx);
      const r = await tx
        .delete(classEnrolments)
        .where(
          and(
            eq(classEnrolments.classId, classId),
            eq(classEnrolments.studentUserId, studentUserId),
            eq(classEnrolments.sessionId, sid),
          ),
        )
        .returning({ id: classEnrolments.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'class.student_removed', 'class', classId, { studentUserId });
    });
  }
}

/** Places students in a class for a session, enforcing capacity and active status; assigns roll numbers. */
export async function enrolInTx(
  tx: Tx,
  a: Actor,
  classId: string,
  ids: string[],
  sessionId: string,
) {
  const [cls] = (
    await tx.execute<{ capacity: number | null }>(
      sql`select capacity from classes where id = ${classId} for update`,
    )
  ).rows;
  if (!cls) throw new AppError('RESOURCE_NOT_FOUND');
  if (!ids.length) return { added: 0, skipped: 0 };
  const active = (
    await tx.execute<{ user_id: string }>(sql`
    select s.user_id from students s
    join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
    where s.user_id in (${inList(ids)})`)
  ).rows.length;
  if (active !== ids.length) throw new AppError('STUDENT_NOT_ACTIVE');
  const already = new Set(
    (
      await tx.execute<{ student_user_id: string }>(sql`
    select student_user_id from class_enrolments where session_id = ${sessionId} and student_user_id in (${inList(ids)})`)
    ).rows.map((r) => r.student_user_id),
  );
  const fresh = ids.filter((i) => !already.has(i));
  const [{ n, maxRoll } = { n: 0, maxRoll: 0 }] = (
    await tx.execute<{ n: number; maxRoll: number }>(sql`
    select count(*)::int as n,
           coalesce(max(nullif(regexp_replace(roll_no, '\\D', '', 'g'), '')::int), 0)::int as "maxRoll"
    from class_enrolments where class_id = ${classId} and session_id = ${sessionId} and status = 'enrolled'`)
  ).rows;
  if (cls.capacity !== null && n + fresh.length > cls.capacity)
    throw new AppError('ACADEMICS_CLASS_FULL');
  if (fresh.length) {
    await tx.insert(classEnrolments).values(
      fresh.map((studentUserId, i) => ({
        institutionId: a.institutionId,
        sessionId,
        classId,
        studentUserId,
        rollNo: String(maxRoll + i + 1),
      })),
    );
  }
  return { added: fresh.length, skipped: ids.length - fresh.length };
}
