import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { SharedCache } from '../../../platform/cache/shared-cache.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertTeacher } from '../../courses/application/courses.service.js';
import { courses } from '../../courses/infrastructure/schema.js';
import { institutionScope } from '../../identity/application/sessions.service.js';
import {
  academicSessions,
  CLASS_LEVELS,
  classEnrolments,
  classes,
  classSubjects,
  institutionSettings,
  rooms,
  sections,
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
  const id = await maybeCurrentSessionId(tx);
  if (!id) throw new AppError('ACADEMICS_NO_CURRENT_SESSION');
  return id;
}

/** The current academic year: the campus's own if it has one, else the organization-wide one. */
export async function maybeCurrentSessionId(tx: Tx): Promise<string | null> {
  const [s] = await tx
    .select({ id: academicSessions.id })
    .from(academicSessions)
    .where(eq(academicSessions.isCurrent, true))
    .orderBy(sql`${academicSessions.campusId} nulls last`)
    .limit(1);
  return s?.id ?? null;
}

/** The year a list or new section is for: the one asked for (must be visible here) or the current one. */
async function yearFor(tx: Tx, sessionId?: string): Promise<string | null> {
  if (!sessionId) return maybeCurrentSessionId(tx);
  const [s] = await tx
    .select({ id: academicSessions.id })
    .from(academicSessions)
    .where(eq(academicSessions.id, sessionId));
  if (!s) throw new AppError('RESOURCE_NOT_FOUND');
  return s.id;
}

/**
 * The academic years "current" means for this person: inside a campus, that campus's current year;
 * at organization level, every campus's current year (each campus keeps its own).
 */
async function currentYearIds(tx: Tx, a: Actor): Promise<string[]> {
  if ('campusId' in a.campus) {
    const id = await maybeCurrentSessionId(tx);
    return id ? [id] : [];
  }
  return (
    await tx.execute<{ id: string }>(sql`select id from academic_sessions where is_current`)
  ).rows.map((r) => r.id);
}

/** Rows of the chosen year, or (by default) of the current year(s); rows from before years existed have no year. */
const yearFilter = (col: string, picked: string | null | undefined, current: string[]) =>
  picked
    ? sql`${sql.raw(col)} = ${picked}`
    : current.length
      ? sql`(${sql.raw(col)} is null or ${sql.raw(col)} in (${sql.join(
          current.map((i) => sql`${i}`),
          sql`, `,
        )}))`
      : sql`${sql.raw(col)} is null`;

/** A correction to a session or term: only what is sent changes. */
export interface PeriodPatch {
  name?: string;
  startsOn?: string;
  endsOn?: string;
}

/** ISO dates compare as text. */
function assertOrder(startsOn: string, endsOn: string) {
  if (endsOn <= startsOn) throw new AppError('ACADEMICS_DATES_REVERSED');
}

/** A term belongs to its session, so it lies inside the session's dates. */
async function assertInSession(tx: Tx, sessionId: string, startsOn: string, endsOn: string) {
  const [s] = await tx
    .select({ startsOn: academicSessions.startsOn, endsOn: academicSessions.endsOn })
    .from(academicSessions)
    .where(eq(academicSessions.id, sessionId));
  if (!s) throw new AppError('RESOURCE_NOT_FOUND');
  if (startsOn < s.startsOn || endsOn > s.endsOn)
    throw new AppError('ACADEMICS_TERM_OUTSIDE_SESSION', {
      startsOn: s.startsOn,
      endsOn: s.endsOn,
    });
}

@Injectable()
export class AcademicsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(SharedCache) private readonly cache: SharedCache,
  ) {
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
        city: row?.city ?? null,
        phone: row?.phone ?? null,
        email: row?.email ?? null,
        timezone: row?.timezone ?? 'Asia/Karachi',
        currency: row?.currency ?? 'PKR',
        locale: row?.locale ?? 'en',
        brandColor: row?.brandColor ?? null,
        passingPercent: row?.passingPercent ?? 40,
        workingDays: row?.workingDays ?? [1, 2, 3, 4, 5, 6],
        hasLogo: Boolean(row?.logo),
        // Changing the currency converts nothing: the page warns first when money is on record.
        hasFinancialRecords:
          (
            await tx.execute(sql`
              select 1 where exists (select 1 from fee_vouchers) or exists (select 1 from ledger_entries)
                or exists (select 1 from payroll_runs)`)
          ).rows.length > 0,
        // Where families pay is the Super Admin's (Admin -> Organization); the organization's
        // first entry is always its default, so any entry means every voucher prints one.
        hasPaymentDetails:
          (await tx.execute(sql`select 1 from org_payment_details limit 1`)).rows.length > 0,
        configured: Boolean(row),
        // True from sign-up until the owner saves the branding (migration 0075).
        brandingPending: row?.brandingPending ?? false,
      };
    });
  }

  async logo(a: Actor) {
    const [row] = await this.tenant(a, (tx) =>
      tx
        .select({ bytes: institutionSettings.logo, type: institutionSettings.logoType })
        .from(institutionSettings),
    );
    return row?.bytes && row.type ? { bytes: row.bytes, type: row.type } : null;
  }

  async updateSettings(a: Actor, input: Partial<typeof institutionSettings.$inferInsert>) {
    await this.tenant(a, async (tx) => {
      const values = { ...input, institutionId: a.institutionId, updatedAt: new Date() };
      await tx
        .insert(institutionSettings)
        .values(values)
        .onConflictDoUpdate({ target: institutionSettings.institutionId, set: values });
      await this.audit(tx, a, 'settings.updated', 'institution_settings', a.institutionId, {
        fields: Object.keys(input),
      });
    });
    await this.forgetBrand(a);
  }

  /**
   * The owner's first-run step: the name and colour everyone sees (the logo is saved by its own
   * call before this one). Clears the pending flag, so the portal opens.
   */
  async confirmBranding(a: Actor, input: { displayName: string; brandColor: string }) {
    await this.tenant(a, async (tx) => {
      const values = {
        displayName: input.displayName,
        brandColor: input.brandColor.toLowerCase(),
        brandingPending: false,
        institutionId: a.institutionId,
        updatedAt: new Date(),
      };
      await tx
        .insert(institutionSettings)
        .values(values)
        .onConflictDoUpdate({ target: institutionSettings.institutionId, set: values });
      await this.audit(tx, a, 'settings.branding_saved', 'institution_settings', a.institutionId, {
        fields: ['displayName', 'brandColor'],
      });
    });
    await this.forgetBrand(a);
  }

  /**
   * /auth/me caches the name, colour, logo flag and pending flag (cosmetic, but a saved change must
   * show on the very next page): drop that institution's cached entries.
   */
  private forgetBrand(a: Actor) {
    return this.cache.forget(institutionScope(a.institutionId));
  }

  // ── Academic periods ───────────────────────────────────────────────────
  listSessions(a: Actor) {
    return this.tenant(a, async (tx) => {
      const ss = await tx.select().from(academicSessions).orderBy(sql`starts_on desc`);
      const ts = await tx.select().from(terms).orderBy(terms.startsOn);
      const camp = new Map(
        (
          await tx.execute<{ id: string; name: string }>(sql`select id, name from campuses`)
        ).rows.map((c) => [c.id, c.name]),
      );
      return ss.map((s) => ({
        ...s,
        campusName: s.campusId ? (camp.get(s.campusId) ?? null) : null,
        terms: ts.filter((t) => t.sessionId === s.id),
      }));
    });
  }

  createSession(
    a: Actor,
    input: { name: string; startsOn: string; endsOn: string; isCurrent?: boolean },
  ) {
    assertOrder(input.startsOn, input.endsOn);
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
      if (makeCurrent && row) {
        // Sections and classes made before any year existed join the first current year.
        await tx.execute(sql`update sections set session_id = ${row.id} where session_id is null`);
        await tx.execute(sql`update classes set session_id = ${row.id} where session_id is null`);
      }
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
    assertOrder(input.startsOn, input.endsOn);
    return this.tenant(a, async (tx) => {
      await assertInSession(tx, input.sessionId, input.startsOn, input.endsOn);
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

  /** Corrects a session's name or dates; its terms must still fit inside them. */
  updateSession(a: Actor, id: string, input: PeriodPatch) {
    return this.tenant(a, async (tx) => {
      const [was] = await tx
        .select()
        .from(academicSessions)
        .where(eq(academicSessions.id, id))
        .for('update');
      if (!was) throw new AppError('RESOURCE_NOT_FOUND');
      const startsOn = input.startsOn ?? was.startsOn;
      const endsOn = input.endsOn ?? was.endsOn;
      assertOrder(startsOn, endsOn);
      // Only when the dates move: a term already outside must not block renaming the session.
      if (startsOn !== was.startsOn || endsOn !== was.endsOn) {
        const inside = await tx.select().from(terms).where(eq(terms.sessionId, id));
        if (inside.some((t) => t.startsOn < startsOn || t.endsOn > endsOn))
          throw new AppError('ACADEMICS_SESSION_EXCLUDES_TERMS');
      }
      const r = await tx
        .update(academicSessions)
        .set(input)
        .where(eq(academicSessions.id, id))
        .returning({ id: academicSessions.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'session.updated', 'academic_session', id);
    });
  }

  updateTerm(a: Actor, id: string, input: PeriodPatch) {
    return this.tenant(a, async (tx) => {
      const [was] = await tx.select().from(terms).where(eq(terms.id, id)).for('update');
      if (!was) throw new AppError('RESOURCE_NOT_FOUND');
      const startsOn = input.startsOn ?? was.startsOn;
      const endsOn = input.endsOn ?? was.endsOn;
      assertOrder(startsOn, endsOn);
      await assertInSession(tx, was.sessionId, startsOn, endsOn);
      const r = await tx
        .update(terms)
        .set(input)
        .where(eq(terms.id, id))
        .returning({ id: terms.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'term.updated', 'term', id);
    });
  }

  /**
   * Removes a session made by mistake, with its terms and its empty sections. Anything that uses it
   * (classes, enrolments, exams, remarks, promotions) blocks the delete: the foreign keys decide,
   * since rows of other campuses are not visible here.
   */
  deleteSession(a: Actor, id: string) {
    return this.blockedIfUsed(a, async (tx) => {
      const [was] = await tx.select().from(academicSessions).where(eq(academicSessions.id, id));
      if (!was) throw new AppError('RESOURCE_NOT_FOUND');
      if (was.isCurrent) {
        const others = await tx
          .select({ id: academicSessions.id })
          .from(academicSessions)
          .where(ne(academicSessions.id, id))
          .limit(1);
        if (others.length) throw new AppError('ACADEMICS_SESSION_IS_CURRENT');
      }
      await tx.delete(terms).where(eq(terms.sessionId, id));
      await tx.execute(sql`
        delete from sections s where s.session_id = ${id}
          and not exists (select 1 from classes c where c.section_id = s.id)`);
      const r = await tx
        .delete(academicSessions)
        .where(eq(academicSessions.id, id))
        .returning({ id: academicSessions.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'session.deleted', 'academic_session', id, { name: was.name });
    });
  }

  deleteTerm(a: Actor, id: string) {
    return this.blockedIfUsed(a, async (tx) => {
      const r = await tx
        .delete(terms)
        .where(eq(terms.id, id))
        .returning({ id: terms.id, name: terms.name });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'term.deleted', 'term', id, { name: r[0]?.name });
    });
  }

  private async blockedIfUsed(a: Actor, work: (tx: Tx) => Promise<void>) {
    try {
      await this.tenant(a, work);
    } catch (e) {
      // the transaction has already rolled back here
      for (let c: unknown = e; c; c = (c as { cause?: unknown }).cause) {
        if ((c as { code?: unknown }).code === '23503')
          throw new AppError('ACADEMICS_PERIOD_IN_USE');
      }
      throw e;
    }
  }

  // ── Sections, classes, subjects, rooms ─────────────────────────────────
  /** Sections of one academic year (default: the current one). */
  listSections(a: Actor, sessionId?: string) {
    return this.tenant(a, async (tx) => {
      const picked = sessionId ? await yearFor(tx, sessionId) : null;
      const current = picked ? [] : await currentYearIds(tx, a);
      return (
        await tx.execute<{
          id: string;
          name: string;
          campus_id: string | null;
          sort_order: number;
          classes: number;
        }>(sql`
          select s.id, s.name, s.campus_id, s.sort_order, (select count(*)::int from classes c where c.section_id = s.id) as classes
          from sections s where ${yearFilter('s.session_id', picked, current)} order by s.sort_order, s.name`)
      ).rows.map((x) => ({
        id: x.id,
        name: x.name,
        campusId: x.campus_id,
        sortOrder: x.sort_order,
        classes: x.classes,
      }));
    });
  }

  createSection(a: Actor, input: { name: string; sortOrder?: number; sessionId?: string }) {
    return this.tenant(a, async (tx) => {
      const sessionId = await yearFor(tx, input.sessionId);
      const [row] = await tx
        .insert(sections)
        .values({ institutionId: a.institutionId, ...input, sessionId })
        .returning({ id: sections.id });
      await this.audit(tx, a, 'section.created', 'section', row?.id);
      return { id: row?.id as string };
    });
  }

  deleteSection(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx
        .delete(sections)
        .where(eq(sections.id, id))
        .returning({ id: sections.id, name: sections.name }); // FK blocks it while classes exist
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'section.deleted', 'section', id, { name: r[0]?.name });
    });
  }

  /**
   * Removes a class made by mistake. Its subject list goes with it; students (current or past) or any
   * record that uses it (attendance, exams, homework, fees, timetable, courses...) block the delete,
   * so no history is ever lost. The foreign keys are the final guard.
   */
  async deleteClass(a: Actor, id: string) {
    try {
      await this.tenant(a, async (tx) => {
        const [row] = (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from class_enrolments where class_id = ${id}`,
          )
        ).rows;
        if (row?.n) throw new AppError('ACADEMICS_CLASS_HAS_STUDENTS');
        await tx.delete(classSubjects).where(eq(classSubjects.classId, id));
        const r = await tx
          .delete(classes)
          .where(eq(classes.id, id))
          .returning({ id: classes.id, name: classes.name });
        if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
        await this.audit(tx, a, 'class.deleted', 'class', id, { name: r[0]?.name });
      });
    } catch (e) {
      // the transaction has already rolled back here
      for (let c: unknown = e; c; c = (c as { cause?: unknown }).cause) {
        if ((c as { code?: unknown }).code === '23503')
          throw new AppError('ACADEMICS_CLASS_IN_USE');
      }
      throw e;
    }
  }

  /** Classes of one academic year (default: the current one), so every class picker follows the year. */
  listClasses(a: Actor, sessionId?: string) {
    return this.tenant(a, async (tx) => {
      const picked = sessionId ? await yearFor(tx, sessionId) : null;
      const current = picked ? [] : await currentYearIds(tx, a);
      const r = await tx.execute<{
        id: string;
        name: string;
        level: number | null;
        section_id: string;
        section_name: string;
        capacity: number | null;
        teacher_id: string | null;
        teacher_name: string | null;
        students: number;
        courses: number;
        campus_id: string;
      }>(sql`
        select c.id, c.campus_id, c.name, c.level, c.section_id, s.name as section_name, c.capacity,
               c.class_teacher_user_id as teacher_id, u.display_name as teacher_name,
               (select count(*)::int from class_enrolments e
                  join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
                  where e.class_id = c.id and e.session_id = c.session_id and e.status = 'enrolled') as students,
               (select count(*)::int from courses co where co.class_id = c.id) as courses
        from classes c join sections s on s.id = c.section_id
        left join users u on u.id = c.class_teacher_user_id
        where ${yearFilter('c.session_id', picked, current)}
        order by s.sort_order, s.name, c.name`);
      return r.rows.map((x) => ({
        id: x.id,
        name: x.name,
        level: x.level,
        sectionId: x.section_id,
        sectionName: x.section_name,
        capacity: x.capacity,
        classTeacherUserId: x.teacher_id,
        classTeacherName: x.teacher_name,
        students: x.students,
        courses: x.courses,
        campusId: x.campus_id,
      }));
    });
  }

  createClass(
    a: Actor,
    input: {
      sectionId: string;
      name?: string;
      level?: number;
      capacity?: number;
      classTeacherUserId?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.classTeacherUserId) await assertTeacher(tx, input.classTeacherUserId);
      // A class lives in its section's academic year.
      const [sec] = await tx
        .select({ sessionId: sections.sessionId })
        .from(sections)
        .where(eq(sections.id, input.sectionId));
      if (!sec) throw new AppError('RESOURCE_NOT_FOUND');
      const [row] = await tx
        .insert(classes)
        .values({
          institutionId: a.institutionId,
          ...input,
          name: input.name ?? CLASS_LEVELS[input.level ?? -1] ?? '',
          sessionId: sec.sessionId,
        })
        .returning({ id: classes.id });
      await this.audit(tx, a, 'class.created', 'class', row?.id);
      return { id: row?.id as string };
    });
  }

  updateClass(
    a: Actor,
    id: string,
    input: {
      sectionId?: string;
      name?: string;
      level?: number | null;
      capacity?: number | null;
      classTeacherUserId?: string | null;
    },
  ) {
    return this.tenant(a, async (tx) => {
      if (input.classTeacherUserId) await assertTeacher(tx, input.classTeacherUserId);
      if (!Object.keys(input).length) return;
      if (input.sectionId) {
        // A class only moves between sections of its own year and campus.
        const [same] = (
          await tx.execute(sql`
            select 1 from classes c join sections s on s.id = ${input.sectionId}
              and s.campus_id = c.campus_id and s.session_id is not distinct from c.session_id
            where c.id = ${id}`)
        ).rows;
        if (!same) throw new AppError('RESOURCE_NOT_FOUND');
      }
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
      // Everyone who was in this class in its year, still there or not, with what the year left behind.
      // A class made before any academic year exists simply has nobody in it yet.
      const yearId = c.sessionId ?? (await maybeCurrentSessionId(tx));
      const st = await tx.execute<{
        user_id: string;
        name: string;
        roll_no: string | null;
        username: string | null;
        status: string;
        archived: boolean;
        att: number | null;
        avg: number | null;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, e.roll_no, li.username, e.status,
          (select (st.archived_at is not null) from students st where st.institution_id = e.institution_id and st.user_id = e.student_user_id) as archived,
          (select round(100.0 * count(*) filter (where ca.status in ('present','late')) / nullif(count(*), 0))::int
             from class_attendance ca where ca.student_user_id = e.student_user_id and ca.class_id = e.class_id) as att,
          (select round(100.0 * sum(m.marks) / nullif(sum(p.max_marks), 0))::int
             from exam_marks m join exams x on x.id = m.exam_id and x.status = 'published' and x.class_id = e.class_id
             join exam_papers p on p.exam_id = m.exam_id and p.subject_id = m.subject_id
             where m.student_user_id = e.student_user_id and not m.absent) as avg
        from class_enrolments e
        join users u on u.id = e.student_user_id
        left join login_identifiers li on li.institution_id = e.institution_id and li.user_id = e.student_user_id
        where e.class_id = ${id} and e.session_id = ${yearId}
        order by (e.status = 'enrolled') desc,
          nullif(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`);
      // The class's courses. A past year may still list a subject studied before courses held
      // them all (0071): it shows with no course to open.
      const sub = await tx.execute<{
        course_id: string | null;
        subject_id: string;
        name: string;
        code: string | null;
        teacher_id: string | null;
        teacher: string | null;
      }>(sql`
        select co.id as course_id, cs.subject_id, coalesce(co.name, s.name) as name, co.code,
               cs.teacher_user_id as teacher_id, u.display_name as teacher
        from class_subjects cs join subjects s on s.id = cs.subject_id
        left join courses co on co.class_id = cs.class_id and co.subject_id = cs.subject_id
        left join users u on u.id = cs.teacher_user_id where cs.class_id = ${id} order by 3`);
      return {
        ...c,
        students: st.rows.map((x) => ({
          userId: x.user_id,
          name: x.name,
          rollNo: x.roll_no,
          username: x.username,
          status: x.status,
          archived: x.archived,
          attendancePercent: x.att,
          averagePercent: x.avg,
        })),
        courses: sub.rows.map((x) => ({
          courseId: x.course_id,
          subjectId: x.subject_id,
          name: x.name,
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
      level: number | null;
      section_name: string;
      capacity: number | null;
      teacher_id: string | null;
      teacher_name: string | null;
      session_id: string | null;
      session_name: string | null;
      is_current: boolean | null;
    }>(sql`
      select c.id, c.name, c.level, s.name as section_name, c.capacity, c.class_teacher_user_id as teacher_id, u.display_name as teacher_name,
             c.session_id, y.name as session_name, y.is_current
      from classes c join sections s on s.id = c.section_id left join users u on u.id = c.class_teacher_user_id
      left join academic_sessions y on y.id = c.session_id where c.id = ${id}`);
    return r.rows.map((x) => ({
      id: x.id,
      name: x.name,
      level: x.level,
      sessionId: x.session_id,
      sessionName: x.session_name,
      isCurrentYear: x.is_current ?? true,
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
            campusId: string | null;
          }>(sql`
          select s.id, s.campus_id as "campusId", s.name, s.code, s.category, s.description, s.active,
                 (select count(*)::int from class_subjects cs join classes c on c.id = cs.class_id
                   where cs.subject_id = s.id and (c.session_id is null or exists (select 1 from academic_sessions y where y.id = c.session_id and y.is_current))) as classes
          from subjects s order by s.name`)
        ).rows,
    );
  }

  /** Each room carries its campus name, so same-named rooms in different campuses can be told apart. */
  listRooms(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            name: string;
            capacity: number | null;
            roomType: string;
            campusName: string;
          }>(
            sql`select r.id, r.name, r.capacity, r.room_type as "roomType", c.name as "campusName"
              from rooms r join campuses c on c.id = r.campus_id order by r.name, c.name`,
          )
        ).rows,
    );
  }

  createRoom(a: Actor, input: { name: string; capacity?: number; roomType?: string }) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(rooms)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: rooms.id });
      await this.audit(tx, a, 'room.created', 'room', row?.id);
      return { id: row?.id as string };
    });
  }

  updateRoom(
    a: Actor,
    id: string,
    input: { name?: string; capacity?: number | null; roomType?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx
        .update(rooms)
        .set(input)
        .where(eq(rooms.id, id))
        .returning({ id: rooms.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'room.updated', 'room', id, input);
    });
  }

  /**
   * Copies one year's sections, classes (name, capacity) and each class's subjects into another
   * year. Teachers come along only when asked; students never do. Anything already present in the
   * target year (same name) is kept as it is, so running it twice changes nothing.
   */
  copyStructure(
    a: Actor,
    toSessionId: string,
    input: { fromSessionId: string; includeTeachers: boolean },
  ) {
    return this.tenant(a, (tx) => this.copyInto(tx, a, toSessionId, input));
  }

  /**
   * "Use this class structure in other campuses": copies one campus's sections, classes and their
   * shared subjects into each chosen campus's current year (made from the source year's name and
   * dates when that campus has none). Teachers are not copied: they belong to their own campus.
   * Organization level only, where every campus is visible.
   */
  copyToCampuses(
    a: Actor,
    input: { fromSessionId: string; fromCampusId: string; toCampusIds: string[] },
  ) {
    if ('campusId' in a.campus) throw new AppError('CAMPUS_NOT_ALLOWED');
    return this.tenant(a, async (tx) => {
      const [src] = (
        await tx.execute<{ name: string; starts_on: string; ends_on: string }>(sql`
          select name, starts_on::text, ends_on::text from academic_sessions where id = ${input.fromSessionId}`)
      ).rows;
      if (!src) throw new AppError('RESOURCE_NOT_FOUND');
      const done: { campusId: string; sections: number; classes: number; courses: number }[] = [];
      for (const campusId of input.toCampusIds) {
        if (campusId === input.fromCampusId) continue;
        let [year] = (
          await tx.execute<{ id: string }>(sql`
            select id from academic_sessions where is_current and (campus_id = ${campusId} or campus_id is null)
            order by campus_id nulls last limit 1`)
        ).rows;
        if (!year)
          [year] = await tx
            .insert(academicSessions)
            .values({
              institutionId: a.institutionId,
              campusId,
              name: src.name,
              startsOn: src.starts_on,
              endsOn: src.ends_on,
              isCurrent: true,
            })
            .returning({ id: academicSessions.id });
        if (!year) continue;
        const counts = await this.copyInto(tx, a, year.id, {
          fromSessionId: input.fromSessionId,
          includeTeachers: false,
          fromCampusId: input.fromCampusId,
          toCampusId: campusId,
        });
        done.push({ campusId, ...counts });
      }
      return done;
    });
  }

  /** Also used by the year-end rollover (PromotionsService) inside its own transaction. */
  async copyInto(
    tx: Tx,
    a: Actor,
    toSessionId: string,
    input: {
      fromSessionId: string;
      includeTeachers: boolean;
      /** Copy between campuses: only this campus's structure, re-stamped for toCampusId. */
      fromCampusId?: string;
      toCampusId?: string;
    },
  ) {
    {
      const to = await yearFor(tx, toSessionId);
      const from = await yearFor(tx, input.fromSessionId);
      const acrossCampuses = Boolean(input.toCampusId);
      if (!to || !from || (to === from && !acrossCampuses))
        throw new AppError('VALIDATION_FAILED', [
          { path: 'fromSessionId', message: 'choose a different year to copy from' },
        ]);
      const [target] = (
        await tx.execute<{ campus_id: string | null }>(
          sql`select campus_id from academic_sessions where id = ${to}`,
        )
      ).rows;
      // A year that belongs to one campus only receives that campus's sections and classes.
      const onlyCampus = input.fromCampusId ?? target?.campus_id ?? null;
      const campusFor = (own: string) => input.toCampusId ?? own;
      const keepTeachers = input.includeTeachers;
      // Teachers who have left (archived or deactivated) are not carried into the new year.
      const active = new Set(
        (
          await tx.execute<{ user_id: string }>(
            sql`select user_id from memberships where status = 'active'`,
          )
        ).rows.map((r) => r.user_id),
      );
      const teacher = (id: string | null) => (keepTeachers && id && active.has(id) ? id : null);
      const secs = await tx
        .select()
        .from(sections)
        .where(
          and(
            eq(sections.sessionId, from),
            onlyCampus ? eq(sections.campusId, onlyCampus) : undefined,
          ),
        )
        .orderBy(sections.sortOrder, sections.name);
      const counts = { sections: 0, classes: 0, courses: 0 };
      const secMap = new Map<string, string>();
      for (const s of secs) {
        const made = await tx
          .insert(sections)
          .values({
            institutionId: a.institutionId,
            campusId: campusFor(s.campusId),
            sessionId: to,
            name: s.name,
            sortOrder: s.sortOrder,
          })
          .onConflictDoNothing()
          .returning({ id: sections.id });
        if (made[0]) counts.sections++;
        const [target] = made.length
          ? made
          : await tx
              .select({ id: sections.id })
              .from(sections)
              .where(
                and(
                  eq(sections.sessionId, to),
                  eq(sections.campusId, campusFor(s.campusId)),
                  eq(sections.name, s.name),
                ),
              );
        if (target) secMap.set(s.id, target.id);
      }
      const cls = await tx
        .select()
        .from(classes)
        .where(
          and(
            eq(classes.sessionId, from),
            onlyCampus ? eq(classes.campusId, onlyCampus) : undefined,
          ),
        );
      for (const c of cls) {
        const sectionId = secMap.get(c.sectionId);
        if (!sectionId) continue;
        const made = await tx
          .insert(classes)
          .values({
            institutionId: a.institutionId,
            campusId: campusFor(c.campusId),
            sessionId: to,
            sectionId,
            name: c.name,
            level: c.level,
            capacity: c.capacity,
            classTeacherUserId: teacher(c.classTeacherUserId),
          })
          .onConflictDoNothing()
          .returning({ id: classes.id });
        const target = made[0];
        if (!target) continue; // already there: leave its courses alone
        counts.classes++;
        // The class's courses come too (their subjects follow from the names, in the new campus
        // when copying across campuses), then the timetable generator's settings for each.
        const old = await tx.execute<{ name: string; code: string | null; teacher: string | null }>(
          sql`select name, code, teacher_user_id as teacher from courses where class_id = ${c.id} order by name`,
        );
        const campusId = campusFor(c.campusId);
        for (const x of old.rows) {
          // A course code is unique within a campus across years: a taken one is left off.
          const taken = x.code
            ? (
                await tx.execute(
                  sql`select 1 from courses where campus_id = ${campusId} and lower(code) = lower(${x.code})`,
                )
              ).rows.length > 0
            : true;
          await tx.insert(courses).values({
            institutionId: a.institutionId,
            campusId,
            name: x.name,
            code: taken ? null : x.code,
            classId: target.id,
            teacherUserId: teacher(x.teacher),
          });
          counts.courses++;
        }
        await tx.execute(sql`
          update class_subjects n set periods_per_week = o.periods_per_week,
            needs_room_type = o.needs_room_type, allow_double = o.allow_double
          from class_subjects o
          join subjects os on os.id = o.subject_id
          join subjects ns on lower(btrim(ns.name)) = lower(btrim(os.name))
          where o.class_id = ${c.id} and n.class_id = ${target.id} and n.subject_id = ns.id`);
      }
      await this.audit(tx, a, 'academics.structure_copied', 'academic_session', to, {
        from,
        includeTeachers: keepTeachers,
        ...(acrossCampuses
          ? { fromCampusId: input.fromCampusId, toCampusId: input.toCampusId }
          : {}),
        ...counts,
      });
      return counts;
    }
  }

  /** Every class a student has been in, newest year first, with how each year ended. */
  studentHistory(a: Actor, studentUserId: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        session_id: string;
        session: string;
        starts_on: string;
        class_id: string;
        class_name: string;
        section: string;
        roll_no: string | null;
        status: string;
        decision: string | null;
        to_class: string | null;
        to_session: string | null;
        att: number | null;
      }>(sql`
        select e.session_id, y.name as session, y.starts_on::text, e.class_id, c.name as class_name, s.name as section,
          e.roll_no, e.status,
          (select p.action from promotions p where p.student_user_id = e.student_user_id and p.from_class_id = e.class_id
             and p.from_session_id = e.session_id order by p.decided_at desc limit 1) as decision,
          (select tc.name from promotions p join classes tc on tc.id = p.to_class_id where p.student_user_id = e.student_user_id
             and p.from_class_id = e.class_id and p.from_session_id = e.session_id order by p.decided_at desc limit 1) as to_class,
          (select ty.name from promotions p join academic_sessions ty on ty.id = p.to_session_id where p.student_user_id = e.student_user_id
             and p.from_class_id = e.class_id and p.from_session_id = e.session_id order by p.decided_at desc limit 1) as to_session,
          (select round(100.0 * count(*) filter (where ca.status in ('present','late')) / nullif(count(*), 0))::int
             from class_attendance ca where ca.student_user_id = e.student_user_id and ca.class_id = e.class_id) as att
        from class_enrolments e
        join academic_sessions y on y.id = e.session_id
        join classes c on c.id = e.class_id join sections s on s.id = c.section_id
        where e.student_user_id = ${studentUserId}
        order by y.starts_on desc, e.created_at desc`);
      return r.rows.map((x) => ({
        sessionId: x.session_id,
        session: x.session,
        classId: x.class_id,
        className: x.class_name,
        section: x.section,
        rollNo: x.roll_no,
        status: x.status,
        decision: x.decision,
        movedTo: x.to_class ? `${x.to_class}${x.to_session ? ` (${x.to_session})` : ''}` : null,
        attendancePercent: x.att,
      }));
    });
  }

  // ── Class enrolment (current session) ──────────────────────────────────
  /** Active students with no class yet in the current session. */
  unassignedStudents(a: Actor, sessionId?: string) {
    return this.tenant(a, async (tx) => {
      // Without a year picked: students with no class in any current year.
      const picked = sessionId ? await yearFor(tx, sessionId) : null;
      const current = picked ? [picked] : await currentYearIds(tx, a);
      if (!current.length) return [];
      const r = await tx.execute<{ user_id: string; name: string }>(sql`
        select s.user_id, u.display_name as name from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        join users u on u.id = s.user_id
        where s.archived_at is null and not exists (
          select 1 from class_enrolments e where e.session_id in (${sql.join(
            current.map((i) => sql`${i}`),
            sql`, `,
          )}) and e.student_user_id = s.user_id)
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
        sessionId ?? (await classYear(tx, classId)),
      );
      await this.audit(tx, a, 'class.students_enrolled', 'class', classId, r);
      return r;
    });
  }

  /** Corrects a student's roll no. in a class. It must stay unique among the class's students. */
  setRollNo(a: Actor, classId: string, studentUserId: string, rollNo: string | null) {
    return this.tenant(a, async (tx) => {
      const sid = await classYear(tx, classId);
      const [e] = (
        await tx.execute<{ id: string }>(sql`
          select id from class_enrolments where class_id = ${classId} and session_id = ${sid}
            and student_user_id = ${studentUserId} and status = 'enrolled' for update`)
      ).rows;
      if (!e) throw new AppError('STUDENT_NOT_IN_CLASS');
      if (rollNo !== null) {
        const clash = await tx.execute(sql`
          select 1 from class_enrolments where class_id = ${classId} and session_id = ${sid}
            and status = 'enrolled' and roll_no = ${rollNo} and id <> ${e.id}
          union all
          select 1 from students where placement_class_id = ${classId} and placement_roll_no = ${rollNo} and archived_at is null`);
        if (clash.rows.length) throw new AppError('ACADEMICS_ROLL_NO_TAKEN');
      }
      await tx.execute(sql`update class_enrolments set roll_no = ${rollNo} where id = ${e.id}`);
      await this.audit(tx, a, 'class.roll_no_changed', 'class', classId, { studentUserId, rollNo });
    });
  }

  removeFromClass(a: Actor, classId: string, studentUserId: string) {
    return this.tenant(a, async (tx) => {
      const sid = await classYear(tx, classId);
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

/** The academic year a class belongs to (classes from before years existed use the current year). */
export async function classYear(tx: Tx, classId: string): Promise<string> {
  const [c] = await tx
    .select({ sessionId: classes.sessionId })
    .from(classes)
    .where(eq(classes.id, classId));
  if (!c) throw new AppError('RESOURCE_NOT_FOUND');
  return c.sessionId ?? (await currentSessionId(tx));
}

/** Places students in a class for a session, enforcing capacity and active status; assigns roll numbers. */
export async function enrolInTx(
  tx: Tx,
  a: Actor,
  classId: string,
  ids: string[],
  sessionId: string,
  opts: { strict?: boolean } = {},
) {
  const [cls] = (
    await tx.execute<{ capacity: number | null; session_id: string | null; campus_id: string }>(
      sql`select capacity, session_id, campus_id from classes where id = ${classId} for update`,
    )
  ).rows;
  if (!cls) throw new AppError('RESOURCE_NOT_FOUND');
  if (cls.session_id && cls.session_id !== sessionId) throw new AppError('ACADEMICS_WRONG_YEAR');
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
  // Promotion must not quietly skip someone who already has a class that year.
  if (opts.strict && already.size) throw new AppError('ACADEMICS_ALREADY_ENROLLED');
  const fresh = ids.filter((i) => !already.has(i));
  // Next free roll no.: above every roll no. in the class, including those reserved for students
  // who were added with this class and are still waiting to be activated.
  const [{ n, maxRoll } = { n: 0, maxRoll: 0 }] = (
    await tx.execute<{ n: number; maxRoll: number }>(sql`
    select (select count(*)::int from class_enrolments e
              join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
              where e.class_id = ${classId} and e.session_id = ${sessionId} and e.status = 'enrolled') as n,
           greatest(
             coalesce((select max(nullif(regexp_replace(roll_no, '\\D', '', 'g'), '')::int) from class_enrolments
                        where class_id = ${classId} and session_id = ${sessionId} and status = 'enrolled'), 0),
             coalesce((select max(nullif(regexp_replace(placement_roll_no, '\\D', '', 'g'), '')::int) from students
                        where placement_class_id = ${classId} and archived_at is null), 0)
           )::int as "maxRoll"`)
  ).rows;
  if (cls.capacity !== null && n + fresh.length > cls.capacity)
    throw new AppError('ACADEMICS_CLASS_FULL');
  if (fresh.length) {
    await tx.insert(classEnrolments).values(
      fresh.map((studentUserId, i) => ({
        institutionId: a.institutionId,
        // The class's campus: at organization level there is no session campus to stamp.
        campusId: cls.campus_id,
        sessionId,
        classId,
        studentUserId,
        rollNo: String(maxRoll + i + 1),
      })),
    );
  }
  return { added: fresh.length, skipped: ids.length - fresh.length };
}
