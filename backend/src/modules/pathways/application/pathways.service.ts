import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { mediaKinds } from '../../files/application/files.service.js';
import { round1 } from '../../learning/application/rules.js';

export interface ResourceInput {
  title: string;
  url?: string | null;
  fileId?: string | null;
}

/** How far a student is through a pathway, and whether they have earned its certificate. */
export interface Standing {
  totalLessons: number;
  doneLessons: number;
  percent: number;
  /** Average of the student's published results in the pathway's courses; null when there are none. */
  grade: number | null;
  passing: number;
  eligible: boolean;
  certificate: { id: string; serial: string } | null;
  courses: { id: string; name: string; total: number; done: number }[];
}

@Injectable()
export class PathwaysService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** Mine, or any pathway for an administrator; someone else's is "not found". */
  private async own(tx: Tx, s: Scope, id: string) {
    const [p] = (
      await tx.execute<{ id: string; campus_id: string; title: string; created_by: string }>(
        sql`select id, campus_id, title, created_by from pathways where id = ${id}`,
      )
    ).rows;
    if (!p || (!s.all && p.created_by !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
    return p;
  }

  // ── Teacher ────────────────────────────────────────────────────────────

  list(s: Scope) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        title: string;
        status: string;
        courses: number;
        students: number;
        certificates: number;
      }>(sql`
        select p.id, p.title, p.status,
          (select count(*)::int from pathway_courses c where c.pathway_id = p.id) as courses,
          (select count(*)::int from pathway_students x where x.pathway_id = p.id) as students,
          (select count(*)::int from pathway_certificates x where x.pathway_id = p.id) as certificates
        from pathways p ${s.all ? sql`` : sql`where p.created_by = ${s.userId}`} order by p.created_at desc`);
      return r.rows;
    });
  }

  create(s: Scope, input: { title: string; description?: string | null }) {
    return this.tenant(s, async (tx) => {
      const campus = 'campusId' in s.campus ? s.campus.campusId : undefined;
      if (!campus) throw new AppError('CAMPUS_NOT_SELECTED');
      const id = randomUUID();
      await tx.execute(sql`
        insert into pathways (institution_id, campus_id, id, title, description, created_by)
        values (${s.institutionId}, ${campus}, ${id}, ${input.title.trim()}, ${input.description?.trim() || null}, ${s.userId})`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'pathway.created',
        entityType: 'pathway',
        entityId: id,
      });
      return { id };
    });
  }

  update(
    s: Scope,
    id: string,
    input: { title?: string; description?: string | null; status?: 'draft' | 'published' },
  ) {
    return this.tenant(s, async (tx) => {
      await this.own(tx, s, id);
      await tx.execute(sql`
        update pathways set title = ${input.title?.trim() ?? sql`title`},
          description = ${input.description === undefined ? sql`description` : input.description?.trim() || null},
          status = ${input.status ?? sql`status`} where id = ${id}`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'pathway.updated',
        entityType: 'pathway',
        entityId: id,
        meta: { status: input.status },
      });
    });
  }

  /** The ordered courses. A teacher may only include courses they teach. */
  setCourses(s: Scope, id: string, courseIds: string[]) {
    return this.tenant(s, async (tx) => {
      const p = await this.own(tx, s, id);
      const ids = [...new Set(courseIds)];
      for (const c of ids) await assertCourse(tx, s, c);
      await tx.execute(sql`delete from pathway_courses where pathway_id = ${id}`);
      for (const [i, c] of ids.entries()) {
        await tx.execute(
          sql`insert into pathway_courses (institution_id, campus_id, pathway_id, course_id, position) values (${s.institutionId}, ${p.campus_id}, ${id}, ${c}, ${i})`,
        );
      }
      return { courses: ids.length };
    });
  }

  setResources(s: Scope, id: string, resources: ResourceInput[]) {
    return this.tenant(s, async (tx) => {
      const p = await this.own(tx, s, id);
      const kinds = await mediaKinds(
        tx,
        resources.map((r) => r.fileId),
      );
      resources.forEach((r, i) => {
        if (Boolean(r.url) === Boolean(r.fileId))
          throw invalid(`resources.${i}`, 'give a link or a file');
        if (r.url && !/^https?:\/\/[^\s]+$/i.test(r.url))
          throw invalid(`resources.${i}.url`, 'a link must start with http:// or https://');
        if (r.fileId && !kinds.has(r.fileId))
          throw invalid(`resources.${i}.fileId`, 'upload the file first');
      });
      await tx.execute(sql`delete from pathway_resources where pathway_id = ${id}`);
      for (const [i, r] of resources.entries()) {
        await tx.execute(sql`
          insert into pathway_resources (institution_id, campus_id, pathway_id, title, url, file_id, position)
          values (${s.institutionId}, ${p.campus_id}, ${id}, ${r.title.trim()}, ${r.url ?? null}, ${r.fileId ?? null}, ${i})`);
      }
      return { resources: resources.length };
    });
  }

  /**
   * Assigns the pathway to every student of a class and/or the named students, and enrols each in
   * the pathway's courses. Students whose payment is pending are skipped, as everywhere; so are,
   * for a teacher without courses:manage, students not already in one of their courses.
   */
  assign(s: Scope, id: string, input: { classId?: string; studentIds?: string[] }) {
    return this.tenant(s, async (tx) => {
      const p = await this.own(tx, s, id);
      const fromClass = input.classId
        ? (
            await tx.execute<{ id: string }>(
              sql`select student_user_id as id from class_enrolments where class_id = ${input.classId} and status = 'enrolled'`,
            )
          ).rows.map((r) => r.id)
        : [];
      const all = [...new Set([...fromClass, ...(input.studentIds ?? [])])];
      if (!all.length) throw invalid('studentIds', 'choose a class or some students');
      // Without courses:manage, only students already in one of the caller's courses can be
      // assigned (the rest are skipped), and only into courses the caller teaches, so assigning
      // never creates a new teacher-of-student relation.
      const mine = s.all ? sql`` : sql`and c.teacher_user_id = ${s.userId}`;
      const taught = s.all
        ? sql``
        : sql`and exists (select 1 from enrollments e join courses c on c.id = e.course_id
                          where e.student_user_id = s.user_id ${mine})`;
      const active = new Set(
        (
          await tx.execute<{ user_id: string }>(sql`
            select s.user_id from students s join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
            where s.user_id in (${inList(all)}) ${taught}`)
        ).rows.map((r) => r.user_id),
      );
      const courses = (
        await tx.execute<{ course_id: string; campus_id: string }>(
          sql`select pc.course_id, c.campus_id from pathway_courses pc join courses c on c.id = pc.course_id where pc.pathway_id = ${id} ${mine}`,
        )
      ).rows;
      for (const stu of all.filter((x) => active.has(x))) {
        await tx.execute(sql`
          insert into pathway_students (institution_id, campus_id, pathway_id, student_user_id, assigned_by)
          values (${s.institutionId}, ${p.campus_id}, ${id}, ${stu}, ${s.userId}) on conflict do nothing`);
        for (const c of courses) {
          await tx.execute(
            sql`insert into enrollments (institution_id, campus_id, course_id, student_user_id) values (${s.institutionId}, ${c.campus_id}, ${c.course_id}, ${stu}) on conflict do nothing`,
          );
        }
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'pathway.assigned',
        entityType: 'pathway',
        entityId: id,
        meta: { students: active.size, skipped: all.length - active.size },
      });
      return {
        assigned: all.filter((x) => active.has(x)).length,
        skipped: all.filter((x) => !active.has(x)).length,
      };
    });
  }

  unassign(s: Scope, id: string, studentUserId: string) {
    return this.tenant(s, async (tx) => {
      await this.own(tx, s, id);
      await tx.execute(
        sql`delete from pathway_students where pathway_id = ${id} and student_user_id = ${studentUserId}`,
      );
    });
  }

  /** The pathway with every assigned student's progress, grade and certificate. */
  detail(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      await this.own(tx, s, id);
      const [p] = (
        await tx.execute<{ id: string; title: string; description: string | null; status: string }>(
          sql`select id, title, description, status from pathways where id = ${id}`,
        )
      ).rows;
      const courses = (
        await tx.execute<{ id: string; name: string }>(
          sql`select c.id, c.name from pathway_courses pc join courses c on c.id = pc.course_id where pc.pathway_id = ${id} order by pc.position`,
        )
      ).rows;
      const resources = (
        await tx.execute<{ title: string; url: string | null; file_id: string | null }>(
          sql`select title, url, file_id from pathway_resources where pathway_id = ${id} order by position`,
        )
      ).rows;
      const students = (
        await tx.execute<{
          id: string;
          name: string;
          total: number;
          done: number;
          grade: number | null;
          serial: string | null;
        }>(sql`
          with lessons as (
            select n.id from content_nodes n join pathway_courses pc on pc.course_id = n.course_id and pc.pathway_id = ${id}
            where n.kind = 'lesson' and content_node_visible(n.id))
          select ps.student_user_id as id, u.display_name as name,
            (select count(*)::int from lessons) as total,
            (select count(*)::int from lesson_progress lp join lessons l on l.id = lp.node_id where lp.student_user_id = ps.student_user_id and lp.completed_at is not null) as done,
            (select avg(r.marks::float8 / a.total_marks * 100) from results r join assessments a on a.id = r.assessment_id
              where a.published and r.marks is not null and r.student_user_id = ps.student_user_id
                and a.course_id in (select course_id from pathway_courses where pathway_id = ${id})) as grade,
            (select serial from pathway_certificates c where c.pathway_id = ${id} and c.student_user_id = ps.student_user_id) as serial
          from pathway_students ps join users u on u.id = ps.student_user_id where ps.pathway_id = ${id} order by u.display_name`)
      ).rows;
      return {
        pathway: p,
        courses,
        resources: resources.map((r) => ({ title: r.title, url: r.url, fileId: r.file_id })),
        students: students.map((x) => ({
          userId: x.id,
          name: x.name,
          percent: x.total ? round1((x.done / x.total) * 100) : 0,
          done: x.done,
          total: x.total,
          grade: x.grade === null ? null : round1(x.grade),
          certificate: x.serial,
        })),
      };
    });
  }

  // ── Student ────────────────────────────────────────────────────────────

  /** Progress, grade and certificate eligibility, all computed from real lessons and published results. */
  async standing(tx: Tx, studentUserId: string, pathwayId: string): Promise<Standing> {
    const courses = (
      await tx.execute<{ id: string; name: string; total: number; done: number }>(sql`
        select pc.course_id as id, c.name,
          count(n.id) filter (where n.kind = 'lesson' and content_node_visible(n.id))::int as total,
          count(p.node_id) filter (where n.kind = 'lesson' and p.completed_at is not null and content_node_visible(n.id))::int as done
        from pathway_courses pc join courses c on c.id = pc.course_id
        left join content_nodes n on n.course_id = pc.course_id
        left join lesson_progress p on p.node_id = n.id and p.student_user_id = ${studentUserId}
        where pc.pathway_id = ${pathwayId} group by pc.course_id, c.name, pc.position order by pc.position`)
    ).rows;
    const total = courses.reduce((n, c) => n + c.total, 0);
    const done = courses.reduce((n, c) => n + c.done, 0);
    const [g] = (
      await tx.execute<{ g: number | null; passing: number | null }>(sql`
        select (select avg(r.marks::float8 / a.total_marks * 100) from results r join assessments a on a.id = r.assessment_id
                 where a.published and r.marks is not null and r.student_user_id = ${studentUserId}
                   and a.course_id in (select course_id from pathway_courses where pathway_id = ${pathwayId})) as g,
               (select passing_percent from institution_settings limit 1) as passing`)
    ).rows;
    const grade = g?.g === null || g?.g === undefined ? null : round1(g.g);
    const passing = g?.passing ?? 40;
    const [cert] = (
      await tx.execute<{ id: string; serial: string }>(
        sql`select id, serial from pathway_certificates where pathway_id = ${pathwayId} and student_user_id = ${studentUserId}`,
      )
    ).rows;
    return {
      totalLessons: total,
      doneLessons: done,
      percent: total ? round1((done / total) * 100) : 0,
      grade,
      passing,
      eligible: total > 0 && done === total && (grade === null || grade >= passing),
      certificate: cert ?? null,
      courses,
    };
  }

  mine(a: Actor) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{ id: string; title: string; description: string | null }>(sql`
          select p.id, p.title, p.description from pathways p join pathway_students ps on ps.pathway_id = p.id
          where ps.student_user_id = ${a.userId} and p.status = 'published' order by ps.assigned_at desc`)
      ).rows;
      return Promise.all(
        rows.map(async (p) => ({ ...p, ...(await this.standing(tx, a.userId, p.id)) })),
      );
    });
  }

  myDetail(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [p] = (
        await tx.execute<{ id: string; title: string; description: string | null }>(sql`
          select p.id, p.title, p.description from pathways p join pathway_students ps on ps.pathway_id = p.id
          where p.id = ${id} and ps.student_user_id = ${a.userId} and p.status = 'published'`)
      ).rows;
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      const resources = (
        await tx.execute<{ title: string; url: string | null; file_id: string | null }>(
          sql`select title, url, file_id from pathway_resources where pathway_id = ${id} order by position`,
        )
      ).rows;
      return {
        ...p,
        ...(await this.standing(tx, a.userId, id)),
        resources: resources.map((r) => ({ title: r.title, url: r.url, fileId: r.file_id })),
      };
    });
  }

  /** The certificate is issued once, only to a student who has finished every lesson and passed. */
  issueCertificate(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const mine = await tx.execute(
        sql`select 1 from pathway_students ps join pathways p on p.id = ps.pathway_id where ps.pathway_id = ${id} and ps.student_user_id = ${a.userId} and p.status = 'published'`,
      );
      if (!mine.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const st = await this.standing(tx, a.userId, id);
      if (st.certificate) return st.certificate;
      if (!st.eligible) throw new AppError('PATHWAY_NOT_ELIGIBLE');
      const serial = `EDU-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
      await tx.execute(sql`
        insert into pathway_certificates (institution_id, campus_id, pathway_id, student_user_id, serial, grade_percent)
        select ${a.institutionId}, p.campus_id, p.id, ${a.userId}, ${serial}, ${st.grade} from pathways p where p.id = ${id}
        on conflict (pathway_id, student_user_id) do nothing`);
      const [c] = (
        await tx.execute<{ id: string; serial: string }>(
          sql`select id, serial from pathway_certificates where pathway_id = ${id} and student_user_id = ${a.userId}`,
        )
      ).rows;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'pathway.certificate_issued',
        entityType: 'pathway',
        entityId: id,
      });
      return c as { id: string; serial: string };
    });
  }

  /** What a printed certificate shows. Readable by the student, their guardian, and staff. */
  certificate(a: Actor, id: string, who: { staff: boolean }) {
    return this.tenant(a, async (tx) => {
      const [c] = (
        await tx.execute<{
          serial: string;
          student_user_id: string;
          student: string;
          pathway: string;
          grade: number | null;
          issued: string;
          org: string;
        }>(sql`
          select c.serial, c.student_user_id, u.display_name as student, p.title as pathway, c.grade_percent::float8 as grade,
                 (to_json(c.issued_at)#>>'{}') as issued,
                 (select coalesce(s.display_name, i.legal_name) from institutions i left join institution_settings s on s.institution_id = i.id where i.id = c.institution_id) as org
          from pathway_certificates c join users u on u.id = c.student_user_id join pathways p on p.id = c.pathway_id
          where c.id = ${id}`)
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      const allowed =
        c.student_user_id === a.userId ||
        who.staff ||
        (
          await tx.execute(
            sql`select 1 from guardian_links where guardian_user_id = ${a.userId} and student_user_id = ${c.student_user_id}`,
          )
        ).rows.length > 0;
      if (!allowed) throw new AppError('RESOURCE_NOT_FOUND');
      return {
        serial: c.serial,
        student: c.student,
        pathway: c.pathway,
        grade: c.grade,
        issuedAt: c.issued,
        organization: c.org,
      };
    });
  }
}
