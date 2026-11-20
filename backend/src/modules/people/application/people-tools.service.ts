import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import { studentForm } from '../http/people.controller.js';
import { PeopleService } from './people.service.js';

export interface ImportRow {
  row: number;
  field?: string;
  message: string;
}

/** Family links, staff notes, spreadsheet import and export, and bulk archive: all through the existing people rules. */
@Injectable()
export class PeopleToolsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {}

  // ── Families ───────────────────────────────────────────────────────────

  /** A student's guardians with how each is related, and siblings (students who share a guardian). */
  family(a: Actor, studentId: string) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const exists = await tx.execute(sql`select 1 from students where user_id = ${studentId}`);
      if (!exists.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const guardians = (
        await tx.execute<{
          id: string;
          name: string;
          email: string | null;
          relationship: string;
        }>(sql`
          select gl.guardian_user_id as id, u.display_name as name, u.email, gl.relationship
          from guardian_links gl join users u on u.id = gl.guardian_user_id where gl.student_user_id = ${studentId} order by u.display_name`)
      ).rows;
      const siblings = (
        await tx.execute<{ id: string; name: string }>(sql`
          select distinct u.id, u.display_name as name from guardian_links mine
          join guardian_links other on other.guardian_user_id = mine.guardian_user_id and other.student_user_id <> mine.student_user_id
          join users u on u.id = other.student_user_id where mine.student_user_id = ${studentId} order by u.display_name`)
      ).rows;
      return { guardians, siblings };
    });
  }

  setRelationship(
    a: Actor,
    input: { guardianUserId: string; studentUserId: string; relationship: string },
  ) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const r = await tx.execute(sql`
        update guardian_links set relationship = ${input.relationship.trim()}
        where guardian_user_id = ${input.guardianUserId} and student_user_id = ${input.studentUserId}
          and exists (select 1 from students where user_id = ${input.studentUserId}) returning 1`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.relationship_set',
        entityType: 'user',
        entityId: input.studentUserId,
        meta: { guardian: input.guardianUserId },
      });
    });
  }

  // ── Notes ──────────────────────────────────────────────────────────────

  notes(a: Actor, studentId: string) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const exists = await tx.execute(sql`select 1 from students where user_id = ${studentId}`);
      if (!exists.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await tx.execute<{
        id: string;
        category: string;
        body: string;
        author: string;
        at: string;
      }>(sql`
        select n.id, n.category, n.body, u.display_name as author, (to_json(n.created_at)#>>'{}') as at
        from student_notes n join users u on u.id = n.author_user_id where n.student_user_id = ${studentId} order by n.created_at desc`);
      return r.rows;
    });
  }

  addNote(a: Actor, studentId: string, input: { category: string; body: string }) {
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const [st] = (
        await tx.execute<{ campus_id: string }>(
          sql`select campus_id from students where user_id = ${studentId}`,
        )
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      const [n] = (
        await tx.execute<{ id: string }>(sql`
          insert into student_notes (institution_id, campus_id, student_user_id, author_user_id, category, body)
          values (${a.institutionId}, ${st.campus_id}, ${studentId}, ${a.userId}, ${input.category}, ${input.body.trim()}) returning id`)
      ).rows;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.note_added',
        entityType: 'user',
        entityId: studentId,
        meta: { category: input.category },
      });
      return { id: (n as { id: string }).id };
    });
  }

  // ── Import ─────────────────────────────────────────────────────────────

  /**
   * Checks every row (shape, phone, duplicates inside the file, usernames already taken); with
   * `dryRun` false it then adds each valid student, reporting any row that still fails. Students are
   * added exactly as the Add student form does: waiting for payment approval, with temporary passwords.
   */
  async importStudents(a: Actor, rows: unknown[], dryRun: boolean) {
    const errors: ImportRow[] = [];
    const valid: { row: number; value: ReturnType<typeof studentForm.parse> }[] = [];
    const seen = new Map<string, number>();
    rows.forEach((raw, i) => {
      const parsed = studentForm.safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          errors.push({ row: i + 1, field: issue.path.join('.'), message: issue.message });
        return;
      }
      const key = parsed.data.username;
      if (seen.has(key)) {
        errors.push({
          row: i + 1,
          field: 'username',
          message: `same username as row ${seen.get(key)}`,
        });
        return;
      }
      seen.set(key, i + 1);
      valid.push({ row: i + 1, value: parsed.data });
    });
    const taken = new Set(
      (
        await this.db.withTenant(tenantCtx(a), (tx) =>
          tx.execute<{ username: string }>(
            sql`select username from login_identifiers where username in (${inList(valid.map((v) => v.value.username))})`,
          ),
        )
      ).rows.map((r) => r.username),
    );
    const ready = valid.filter((v) => {
      if (!taken.has(v.value.username)) return true;
      errors.push({ row: v.row, field: 'username', message: 'already used in this school' });
      return false;
    });
    if (dryRun)
      return {
        dryRun,
        valid: ready.length,
        errors: errors.sort((x, y) => x.row - y.row),
        created: [],
      };

    const created: {
      row: number;
      name: string;
      username: string;
      tempPassword: string;
      guardianTempPassword: string | null;
    }[] = [];
    for (const v of ready) {
      try {
        const r = (await this.people.addStudent(a, v.value)) as {
          tempPassword: string;
          guardian?: { tempPassword?: string | null };
        };
        created.push({
          row: v.row,
          name: v.value.name,
          username: v.value.username,
          tempPassword: r.tempPassword,
          guardianTempPassword: r.guardian?.tempPassword ?? null,
        });
      } catch (e) {
        errors.push({ row: v.row, message: e instanceof AppError ? e.code : 'could not be added' });
      }
    }
    return { dryRun, valid: ready.length, errors: errors.sort((x, y) => x.row - y.row), created };
  }

  // ── Bulk archive, export ───────────────────────────────────────────────

  /** Archives or restores several people, one at a time through the normal rules (owners and yourself stay). */
  async bulk(
    a: Actor,
    kind: 'student' | 'staff',
    action: 'archive' | 'restore',
    userIds: string[],
  ) {
    const results: { userId: string; ok: boolean; code?: string }[] = [];
    for (const id of [...new Set(userIds)]) {
      try {
        await this.people.setArchived(a, kind, id, action === 'archive');
        results.push({ userId: id, ok: true });
      } catch (e) {
        results.push({ userId: id, ok: false, code: e instanceof AppError ? e.code : 'FAILED' });
      }
    }
    return { done: results.filter((r) => r.ok).length, results };
  }

  async exportStudents(a: Actor) {
    const rows = await this.people.listStudents(a);
    return buildXlsx('Students', [
      [
        'Name',
        'Username',
        'Admission no',
        'Class',
        'Roll no',
        'Gender',
        'Date of birth',
        'Status',
        'Guardian',
        'Guardian email',
        'Guardian phone',
      ],
      ...rows.map((s) => [
        s.name,
        s.username,
        s.admissionNo,
        s.className,
        s.rollNo,
        s.gender,
        s.dateOfBirth,
        s.status,
        s.guardians.map((g) => g.name).join('; '),
        s.guardians.map((g) => g.email ?? '').join('; '),
        s.guardians.map((g) => g.phone).join('; '),
      ]),
    ]);
  }

  async exportStaff(a: Actor) {
    const rows = await this.people.listStaff(a);
    return buildXlsx('Staff', [
      ['Name', 'Email', 'Role', 'Employee ID', 'Designation', 'Department', 'Phone', 'Status'],
      ...rows.map((s) => [
        s.name,
        s.email,
        s.role,
        s.employeeId,
        s.designation,
        s.department,
        s.phone,
        s.status,
      ]),
    ]);
  }
}
