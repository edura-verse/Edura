import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { assertRoomToRestore } from '../../billing/application/billing.service.js';
import { FilesService, sniff } from '../../files/application/files.service.js';
import { clearanceProviders } from '../domain/clearance-registry.js';
import { MANUAL_ITEMS, registerBuiltInClearance } from './clearance-providers.js';
import { assertStaff, campusOf, HERE } from './scope.js';

export type ContractType = 'permanent' | 'fixed_term' | 'part_time' | 'visiting';
export type ExitKind = 'resignation' | 'termination' | 'retirement' | 'end_of_contract';

export interface EmploymentInput {
  contractType?: ContractType | null;
  contractStart?: string | null;
  contractEnd?: string | null;
  probationEnd?: string | null;
  /** Only active and probation are set here; notice and exited come from the exit workflow. */
  status?: 'active' | 'probation';
  reportingManagerUserId?: string | null;
  designation?: string | null;
  department?: string | null;
  /** The day a new designation or department takes effect (default today). */
  effectiveFrom?: string | null;
}

export interface DirectoryFilter {
  status?: string;
  department?: string;
  q?: string;
  page: number;
  pageSize: number;
}

/** Permissions that give control over other people or the organization (see assertMayExit). */
const CONTROLS_OTHERS = [
  'roles:manage',
  'members:manage',
  'hr:manage',
  'settings:manage',
  'billing:manage',
  'campuses:manage',
];

const DAY = 86_400_000;
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

@Injectable()
export class HrService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
    @Inject(FilesService) private readonly files: FilesService,
  ) {
    super(db);
    registerBuiltInClearance();
  }

  // ── Directory and dashboard ──────────────────────────────────────────────

  /** Staff with their employment state; staff nobody has recorded yet count as active. */
  directory(a: Actor, f: DirectoryFilter) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const where = sql`where m.status in ('active', 'suspended')
        and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                    where mr.membership_id = m.id and r.key not in ('student', 'guardian') and ${HERE})
        ${f.status ? sql`and coalesce(e.status, 'active') = ${f.status}` : sql``}
        ${f.department ? sql`and p.department = ${f.department}` : sql``}
        ${f.q ? sql`and (u.display_name ilike ${`%${f.q}%`} or p.employee_id ilike ${`%${f.q}%`} or p.designation ilike ${`%${f.q}%`})` : sql``}`;
      const from = sql`from memberships m
        join users u on u.id = m.user_id
        left join staff_profiles p on p.institution_id = m.institution_id and p.user_id = m.user_id
        left join hr_employment e on e.institution_id = m.institution_id and e.user_id = m.user_id
        left join users mgr on mgr.id = e.reporting_manager_user_id`;
      const [n] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n ${from} ${where}`))
        .rows;
      const rows = (
        await tx.execute<{
          user_id: string;
          name: string;
          employee_id: string | null;
          designation: string | null;
          department: string | null;
          joined_on: string | null;
          status: string;
          contract_type: string | null;
          contract_end: string | null;
          manager: string | null;
          on_leave: boolean;
        }>(sql`
          select m.user_id, u.display_name as name, p.employee_id, p.designation, p.department, p.joined_on::text,
            coalesce(e.status, 'active') as status, e.contract_type, e.contract_end::text, mgr.display_name as manager,
            exists (select 1 from leave_days d join leave_applications la on la.id = d.application_id and la.status = 'approved'
                    where d.user_id = m.user_id and d.on_date = ${today}::date) as on_leave
          ${from} ${where}
          order by u.display_name, m.user_id
          limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`)
      ).rows;
      return {
        items: rows.map((x) => ({
          userId: x.user_id,
          name: x.name,
          employeeId: x.employee_id,
          designation: x.designation,
          department: x.department,
          joinedOn: x.joined_on,
          status: x.status,
          contractType: x.contract_type,
          contractEnd: x.contract_end,
          manager: x.manager,
          onLeaveToday: x.on_leave,
        })),
        total: n?.n ?? 0,
        page: f.page,
        pageSize: f.pageSize,
      };
    });
  }

  dashboard(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const [r] = (
        await tx.execute<{
          active: number;
          probation: number;
          notice: number;
          exited: number;
          contracts_ending: number;
          probation_ending: number;
          on_leave: number;
          pending_leave: number;
          open_cycles: number;
        }>(sql`
          with staff as (
            select m.user_id, m.status as mstatus, coalesce(e.status, 'active') as status, e.contract_end, e.probation_end
            from memberships m left join hr_employment e on e.institution_id = m.institution_id and e.user_id = m.user_id
            where m.status in ('active', 'suspended')
              and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                          where mr.membership_id = m.id and r.key not in ('student', 'guardian')))
          select
            count(*) filter (where status = 'active' and mstatus = 'active')::int as active,
            count(*) filter (where status = 'probation')::int as probation,
            count(*) filter (where status = 'notice')::int as notice,
            count(*) filter (where status = 'exited')::int as exited,
            count(*) filter (where status in ('active', 'probation') and contract_end between ${today}::date and ${addDays(today, 60)}::date)::int as contracts_ending,
            count(*) filter (where status = 'probation' and probation_end between ${today}::date and ${addDays(today, 30)}::date)::int as probation_ending,
            (select count(distinct d.user_id) from leave_days d join leave_applications la on la.id = d.application_id and la.status = 'approved'
              where d.on_date = ${today}::date)::int as on_leave,
            (select count(*) from leave_applications where status = 'pending')::int as pending_leave,
            (select count(*) from appraisal_cycles where status = 'open')::int as open_cycles
          from staff`)
      ).rows;
      const ending = (
        await tx.execute<{ user_id: string; name: string; kind: string; on_date: string }>(sql`
          select e.user_id, u.display_name as name, 'contract' as kind, e.contract_end::text as on_date
          from hr_employment e join users u on u.id = e.user_id
          where e.status in ('active', 'probation') and e.contract_end between ${today}::date and ${addDays(today, 60)}::date
          union all
          select e.user_id, u.display_name, 'probation', e.probation_end::text
          from hr_employment e join users u on u.id = e.user_id
          where e.status = 'probation' and e.probation_end between ${today}::date and ${addDays(today, 30)}::date
          union all
          select e.user_id, u.display_name, 'last_day', e.last_working_day::text
          from hr_employment e join users u on u.id = e.user_id where e.status = 'notice'
          order by on_date limit 20`)
      ).rows;
      return {
        counts: {
          active: r?.active ?? 0,
          probation: r?.probation ?? 0,
          notice: r?.notice ?? 0,
          exited: r?.exited ?? 0,
        },
        contractsEnding: r?.contracts_ending ?? 0,
        probationEnding: r?.probation_ending ?? 0,
        onLeaveToday: r?.on_leave ?? 0,
        pendingLeave: r?.pending_leave ?? 0,
        openAppraisalCycles: r?.open_cycles ?? 0,
        upcoming: ending.map((x) => ({
          userId: x.user_id,
          name: x.name,
          kind: x.kind,
          date: x.on_date,
        })),
      };
    });
  }

  // ── Employment record ────────────────────────────────────────────────────

  /** One staff member's HR record: employment, manager, designation history, emergency contacts, documents. */
  profile(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      return this.profileIn(tx, a, userId);
    });
  }

  private async profileIn(tx: Tx, a: Actor, userId: string) {
    const [p] = (
      await tx.execute<{
        name: string;
        email: string | null;
        employee_id: string | null;
        designation: string | null;
        department: string | null;
        joined_on: string | null;
        archived_at: string | null;
        status: string | null;
        contract_type: string | null;
        contract_start: string | null;
        contract_end: string | null;
        probation_end: string | null;
        manager_id: string | null;
        manager: string | null;
        exit_kind: string | null;
        exit_reason: string | null;
        notice_given_on: string | null;
        last_working_day: string | null;
        exited_on: string | null;
        final_settlement: boolean | null;
      }>(sql`
        select u.display_name as name, u.email, p.employee_id, p.designation, p.department, p.joined_on::text,
          p.archived_at::text, e.status, e.contract_type, e.contract_start::text, e.contract_end::text, e.probation_end::text,
          e.reporting_manager_user_id as manager_id, mgr.display_name as manager, e.exit_kind, e.exit_reason,
          e.notice_given_on::text, e.last_working_day::text, e.exited_on::text, e.final_settlement
        from users u
        left join staff_profiles p on p.user_id = u.id and p.institution_id = ${a.institutionId}
        left join hr_employment e on e.user_id = u.id and e.institution_id = ${a.institutionId}
        left join users mgr on mgr.id = e.reporting_manager_user_id
        where u.id = ${userId}`)
    ).rows;
    if (!p) throw new AppError('RESOURCE_NOT_FOUND');
    const history = (
      await tx.execute<{
        designation: string | null;
        department: string | null;
        effective_from: string;
        by: string;
      }>(sql`
        select h.designation, h.department, h.effective_from::text, u.display_name as by
        from hr_designation_history h join users u on u.id = h.recorded_by
        where h.user_id = ${userId} order by h.effective_from desc, h.created_at desc`)
    ).rows;
    return {
      userId,
      name: p.name,
      email: p.email,
      employeeId: p.employee_id,
      designation: p.designation,
      department: p.department,
      joinedOn: p.joined_on,
      archivedAt: p.archived_at,
      employment: {
        status: p.status ?? 'active',
        recorded: p.status !== null,
        contractType: p.contract_type,
        contractStart: p.contract_start,
        contractEnd: p.contract_end,
        probationEnd: p.probation_end,
        reportingManager: p.manager_id ? { userId: p.manager_id, name: p.manager } : null,
        exitKind: p.exit_kind,
        exitReason: p.exit_reason,
        noticeGivenOn: p.notice_given_on,
        lastWorkingDay: p.last_working_day,
        exitedOn: p.exited_on,
        finalSettlement: p.final_settlement ?? false,
      },
      designationHistory: history.map((h) => ({
        designation: h.designation,
        department: h.department,
        effectiveFrom: h.effective_from,
        recordedBy: h.by,
      })),
      emergencyContacts: await this.contactsIn(tx, a, userId),
      documents: await this.documentsIn(tx, userId),
    };
  }

  saveEmployment(a: Actor, userId: string, input: EmploymentInput) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      const today = await todayFor(tx);
      await tx.execute(sql`
        insert into hr_employment (institution_id, user_id) values (${a.institutionId}, ${userId})
        on conflict do nothing`);
      const [cur] = (
        await tx.execute<{
          status: string;
          contract_start: string | null;
          contract_end: string | null;
          contract_type: string | null;
          probation_end: string | null;
          reporting_manager_user_id: string | null;
        }>(sql`
          select status, contract_start::text, contract_end::text, contract_type, probation_end::text, reporting_manager_user_id
          from hr_employment where user_id = ${userId} for update`)
      ).rows;
      if (!cur) throw new AppError('INTERNAL_ERROR');
      if (cur.status === 'exited') throw new AppError('HR_EXITED_USE_REHIRE');
      if (input.status && cur.status === 'notice') throw new AppError('HR_EXIT_ALREADY_STARTED');

      const pick = <T>(v: T | undefined, was: T) => (v === undefined ? was : v);
      const start = pick(input.contractStart, cur.contract_start);
      const end = pick(input.contractEnd, cur.contract_end);
      if (start && end && end < start)
        throw invalid('contractEnd', 'the contract ends before it starts');
      const managerId = pick(input.reportingManagerUserId, cur.reporting_manager_user_id);
      if (managerId) await this.assertManager(tx, userId, managerId);

      await tx.execute(sql`
        update hr_employment set contract_type = ${pick(input.contractType, cur.contract_type)},
          contract_start = ${start}, contract_end = ${end}, probation_end = ${pick(input.probationEnd, cur.probation_end)},
          status = ${input.status ?? cur.status}, reporting_manager_user_id = ${managerId},
          updated_by = ${a.userId}, updated_at = now()
        where user_id = ${userId}`);

      if (input.designation !== undefined || input.department !== undefined) {
        const [prof] = (
          await tx.execute<{ designation: string | null; department: string | null }>(
            sql`select designation, department from staff_profiles where user_id = ${userId}`,
          )
        ).rows;
        const designation = pick(input.designation, prof?.designation ?? null);
        const department = pick(input.department, prof?.department ?? null);
        if (
          designation !== (prof?.designation ?? null) ||
          department !== (prof?.department ?? null)
        ) {
          await tx.execute(sql`
            insert into staff_profiles (institution_id, user_id, designation, department)
            values (${a.institutionId}, ${userId}, ${designation}, ${department})
            on conflict (institution_id, user_id) do update set designation = excluded.designation, department = excluded.department`);
          await tx.execute(sql`
            insert into hr_designation_history (institution_id, user_id, designation, department, effective_from, recorded_by)
            values (${a.institutionId}, ${userId}, ${designation}, ${department}, ${input.effectiveFrom ?? today}::date, ${a.userId})`);
        }
      }
      await this.audit(tx, a, 'hr.employment_saved', 'user', userId, {
        userId,
        status: input.status ?? cur.status,
      });
      return this.profileIn(tx, a, userId);
    });
  }

  /** A manager is another active staff member, and nobody ends up managing their own manager. */
  private async assertManager(tx: Tx, userId: string, managerId: string) {
    if (managerId === userId)
      throw invalid('reportingManagerUserId', 'a person cannot report to themselves');
    await assertStaff(tx, managerId).catch(() => {
      throw invalid('reportingManagerUserId', 'choose a current staff member');
    });
    let up: string | null = managerId;
    for (let i = 0; up && i < 25; i++) {
      const rows: { m: string | null }[] = (
        await tx.execute<{ m: string | null }>(
          sql`select reporting_manager_user_id as m from hr_employment where user_id = ${up}`,
        )
      ).rows;
      up = rows[0]?.m ?? null;
      if (up === userId)
        throw invalid('reportingManagerUserId', 'that would make a reporting loop');
    }
  }

  // ── Emergency contacts ───────────────────────────────────────────────────

  private async contactsIn(tx: Tx, a: Actor, userId: string) {
    const rows = (
      await tx.execute<{ id: string; name: string; relationship: string; phone: string }>(
        sql`select id, name, relationship, phone from hr_emergency_contacts where user_id = ${userId} order by created_at, id`,
      )
    ).rows;
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      relationship: c.relationship,
      phone: this.box.openPii(c.phone, a.institutionId, userId),
    }));
  }

  addContact(
    a: Actor,
    userId: string,
    input: { name: string; relationship: string; phone: string },
  ) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from hr_emergency_contacts where user_id = ${userId}`,
        )
      ).rows;
      if ((n?.n ?? 0) >= 5) throw invalid('name', 'five emergency contacts are enough');
      const sealed = this.box.sealPii(input.phone, a.institutionId, userId);
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into hr_emergency_contacts (institution_id, user_id, name, relationship, phone)
          values (${a.institutionId}, ${userId}, ${input.name}, ${input.relationship}, ${sealed}) returning id`)
      ).rows;
      await this.audit(tx, a, 'hr.contact_added', 'user', userId, { userId, name: input.name });
      return { id: (row as { id: string }).id };
    });
  }

  removeContact(a: Actor, userId: string, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`delete from hr_emergency_contacts where id = ${id} and user_id = ${userId}`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'hr.contact_removed', 'user', userId, { userId });
    });
  }

  // ── Documents ────────────────────────────────────────────────────────────

  private async documentsIn(tx: Tx, userId: string) {
    return (
      await tx.execute<{
        id: string;
        doc_type: string;
        title: string;
        created_at: string;
        uploaded_by: string;
      }>(sql`
        select d.id, d.doc_type, d.title, d.created_at::text, u.display_name as uploaded_by
        from hr_documents d join users u on u.id = d.uploaded_by
        where d.user_id = ${userId} and d.archived_at is null order by d.created_at desc, d.id`)
    ).rows.map((d) => ({
      id: d.id,
      docType: d.doc_type,
      title: d.title,
      uploadedAt: d.created_at,
      uploadedBy: d.uploaded_by,
    }));
  }

  /** A person's own documents (view only). */
  myDocuments(a: Actor) {
    return this.tenant(a, (tx) => this.documentsIn(tx, a.userId));
  }

  /** Stores the file (an image or a PDF, judged by its bytes) and records it against the person. */
  async addDocument(
    a: Actor,
    userId: string,
    input: { docType: string; title: string; name: string; body: Buffer },
  ) {
    const type = sniff(input.body);
    if (!type || type.kind === 'audio') throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    const campusId = await this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      return campusOf(tx, a, userId);
    });
    // The file belongs to the person's campus (campus RLS on files), whoever uploads it.
    const up = await this.files.upload({ ...a, campus: { campusId } }, input.name, input.body);
    return this.tenant(a, async (tx) => {
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into hr_documents (institution_id, user_id, doc_type, title, file_id, uploaded_by)
          values (${a.institutionId}, ${userId}, ${input.docType}, ${input.title}, ${up.id}, ${a.userId}) returning id`)
      ).rows;
      await this.audit(tx, a, 'hr.document_added', 'user', userId, {
        userId,
        title: input.title,
        docType: input.docType,
      });
      return { id: (row as { id: string }).id };
    });
  }

  removeDocument(a: Actor, userId: string, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update hr_documents set archived_at = now() where id = ${id} and user_id = ${userId} and archived_at is null`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'hr.document_removed', 'user', userId, { userId });
    });
  }

  /** The bytes of a document, for HR or for the person it belongs to. Anyone else gets "not found". */
  async readDocument(a: Actor, id: string, canReadAll: boolean) {
    const fileId = await this.tenant(a, async (tx) => {
      const [d] = (
        await tx.execute<{ file_id: string }>(sql`
          select file_id from hr_documents
          where id = ${id} and archived_at is null and (user_id = ${a.userId} or ${canReadAll})`)
      ).rows;
      if (!d) throw new AppError('RESOURCE_NOT_FOUND');
      return d.file_id;
    });
    // The file may sit in another campus than the reader's: access was decided above.
    return this.files.read({ ...a, campus: ALL_CAMPUSES }, fileId, { staff: true });
  }

  // ── Exit workflow ────────────────────────────────────────────────────────

  /** The checklist as stored, with the plain state of the exit. */
  exit(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      return this.exitIn(tx, userId);
    });
  }

  private async exitIn(tx: Tx, userId: string) {
    const [e] = (
      await tx.execute<{
        status: string;
        exit_kind: string | null;
        exit_reason: string | null;
        notice_given_on: string | null;
        last_working_day: string | null;
        exited_on: string | null;
        final_settlement: boolean;
      }>(sql`
        select status, exit_kind, exit_reason, notice_given_on::text, last_working_day::text, exited_on::text, final_settlement
        from hr_employment where user_id = ${userId}`)
    ).rows;
    const items = (
      await tx.execute<{
        key: string;
        label: string;
        kind: string;
        status: string;
        detail: string | null;
        resolved_by: string | null;
        resolved_at: string | null;
      }>(sql`
        select c.key, c.label, c.kind, c.status, c.detail, u.display_name as resolved_by, c.resolved_at::text
        from hr_clearance_items c left join users u on u.id = c.resolved_by
        where c.user_id = ${userId} order by c.kind, c.label`)
    ).rows;
    return {
      status: e?.status ?? 'active',
      kind: e?.exit_kind ?? null,
      reason: e?.exit_reason ?? null,
      noticeGivenOn: e?.notice_given_on ?? null,
      lastWorkingDay: e?.last_working_day ?? null,
      exitedOn: e?.exited_on ?? null,
      finalSettlement: e?.final_settlement ?? false,
      items: items.map((i) => ({
        key: i.key,
        label: i.label,
        kind: i.kind,
        status: i.status,
        detail: i.detail,
        resolvedBy: i.resolved_by,
        resolvedAt: i.resolved_at,
      })),
    };
  }

  async startExit(
    a: Actor,
    held: ReadonlySet<string>,
    userId: string,
    input: { kind: ExitKind; reason?: string; noticeGivenOn?: string; lastWorkingDay: string },
  ) {
    await this.tenant(a, async (tx) => {
      await assertStaff(tx, userId);
      await this.assertMayExit(tx, a, held, userId);
      const today = await todayFor(tx);
      const notice = input.noticeGivenOn ?? today;
      if (input.lastWorkingDay < notice)
        throw invalid('lastWorkingDay', 'the last working day is before the notice date');
      await tx.execute(sql`
        insert into hr_employment (institution_id, user_id) values (${a.institutionId}, ${userId})
        on conflict do nothing`);
      const [cur] = (
        await tx.execute<{ status: string }>(
          sql`select status from hr_employment where user_id = ${userId} for update`,
        )
      ).rows;
      if (cur?.status === 'notice') throw new AppError('HR_EXIT_ALREADY_STARTED');
      if (cur?.status === 'exited') throw new AppError('HR_EXITED_USE_REHIRE');
      await tx.execute(sql`
        update hr_employment set status = 'notice', exit_kind = ${input.kind}, exit_reason = ${input.reason ?? null},
          notice_given_on = ${notice}::date, last_working_day = ${input.lastWorkingDay}::date, final_settlement = false,
          updated_by = ${a.userId}, updated_at = now()
        where user_id = ${userId}`);
      await this.ensureItems(tx, a, userId);
      await this.audit(tx, a, 'hr.exit_started', 'user', userId, {
        userId,
        kind: input.kind,
        lastWorkingDay: input.lastWorkingDay,
      });
    });
    return this.recheck(a, userId);
  }

  /**
   * Nobody ends their own employment here; the Owner never leaves this way; and someone who holds
   * a key that controls other people or the organization (roles, members, HR, settings, billing)
   * can be exited only by a person who holds it too. HR does not need every teacher or accountant
   * permission to exit a teacher or an accountant.
   */
  private async assertMayExit(tx: Tx, a: Actor, held: ReadonlySet<string>, userId: string) {
    if (userId === a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const rows = (
      await tx.execute<{ key: string; k: string | null }>(sql`
        select r.key, rp.permission_key as k from memberships m
        join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        left join role_permissions rp on rp.role_id = r.id and rp.institution_id = r.institution_id
        where m.user_id = ${userId}`)
    ).rows;
    if (!rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    if (rows.some((x) => x.key === 'owner')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    if (rows.some((x) => x.k !== null && CONTROLS_OTHERS.includes(x.k) && !held.has(x.k)))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
  }

  /** One row per registered check and per manual item; rows that exist are left alone. */
  private async ensureItems(tx: Tx, a: Actor, userId: string) {
    const items = [
      ...clearanceProviders().map((p) => ({ key: p.key, label: p.label, kind: 'auto' })),
      ...MANUAL_ITEMS.map((m) => ({ ...m, kind: 'manual' })),
    ];
    for (const i of items)
      await tx.execute(sql`
        insert into hr_clearance_items (institution_id, user_id, key, label, kind)
        values (${a.institutionId}, ${userId}, ${i.key}, ${i.label}, ${i.kind})
        on conflict (institution_id, user_id, key) do nothing`);
  }

  /**
   * Runs every automatic check again and stores what it found. The checks read the whole
   * organization (library, fees and assets are campus data) in their own read-only transaction.
   * ponytail: a book issued between this check and "Complete exit" is not seen; the librarian
   * would have to lend to someone in their notice period.
   */
  async recheck(a: Actor, userId: string) {
    const stored = await this.tenant(a, async (tx) => {
      await assertStaff(tx, userId, true);
      await this.ensureItems(tx, a, userId);
      return (
        await tx.execute<{ key: string; status: string }>(
          sql`select key, status from hr_clearance_items where user_id = ${userId} and kind = 'auto'`,
        )
      ).rows;
    });
    const found = await this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const out = new Map<string, { ok: boolean; detail: string }>();
        for (const p of clearanceProviders()) {
          try {
            out.set(p.key, await p.check(tx, userId));
          } catch {
            // Fail closed: a check that cannot run is not a pass.
            out.set(p.key, { ok: false, detail: 'This could not be checked just now' });
          }
        }
        return out;
      },
    );
    return this.tenant(a, async (tx) => {
      for (const s of stored) {
        const r = found.get(s.key);
        if (!r || s.status === 'waived') continue;
        await tx.execute(sql`
          update hr_clearance_items set status = ${r.ok ? 'cleared' : 'pending'}, detail = ${r.detail},
            resolved_at = ${r.ok ? sql`now()` : sql`null`}, resolved_by = null
          where user_id = ${userId} and key = ${s.key}`);
      }
      return this.exitIn(tx, userId);
    });
  }

  /** HR ticks a manual item, or waives any item with a written reason. */
  resolveItem(
    a: Actor,
    userId: string,
    key: string,
    action: 'clear' | 'waive' | 'reopen',
    note?: string,
  ) {
    return this.tenant(a, async (tx) => {
      const [it] = (
        await tx.execute<{ kind: string; status: string }>(
          sql`select kind, status from hr_clearance_items where user_id = ${userId} and key = ${key} for update`,
        )
      ).rows;
      if (!it) throw new AppError('RESOURCE_NOT_FOUND');
      const [e] = (
        await tx.execute<{ status: string }>(
          sql`select status from hr_employment where user_id = ${userId}`,
        )
      ).rows;
      if (e?.status !== 'notice') throw new AppError('HR_EXIT_NOT_STARTED');
      if (action === 'waive' && !note?.trim()) throw invalid('note', 'say why this item is waived');
      if (action === 'clear' && it.kind === 'auto')
        throw invalid(
          'action',
          'this item is checked automatically; fix it and re-check, or waive it',
        );
      await tx.execute(sql`
        update hr_clearance_items set status = ${action === 'reopen' ? 'pending' : action === 'clear' ? 'cleared' : 'waived'},
          detail = ${action === 'reopen' ? null : (note?.trim() ?? null)},
          resolved_by = ${action === 'reopen' ? null : a.userId}, resolved_at = ${action === 'reopen' ? sql`null` : sql`now()`}
        where user_id = ${userId} and key = ${key}`);
      await this.audit(
        tx,
        a,
        action === 'clear'
          ? 'hr.clearance_cleared'
          : action === 'waive'
            ? 'hr.clearance_waived'
            : 'hr.clearance_reopened',
        'user',
        userId,
        { userId, key },
      );
      return this.exitIn(tx, userId);
    });
  }

  /** Back out of an exit while still in the notice period. */
  cancelExit(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      const [e] = (
        await tx.execute<{ status: string }>(
          sql`select status from hr_employment where user_id = ${userId} for update`,
        )
      ).rows;
      if (e?.status !== 'notice') throw new AppError('HR_EXIT_NOT_STARTED');
      await tx.execute(sql`
        update hr_employment set status = 'active', exit_kind = null, exit_reason = null, notice_given_on = null,
          last_working_day = null, final_settlement = false, updated_by = ${a.userId}, updated_at = now()
        where user_id = ${userId}`);
      await tx.execute(sql`delete from hr_clearance_items where user_id = ${userId}`);
      await this.audit(tx, a, 'hr.exit_cancelled', 'user', userId, { userId });
    });
  }

  /**
   * Completes the exit: every checklist item must be cleared or waived, and the last working day
   * must have come. The person is archived the same way People > Archive does it (membership
   * suspended, face data deleted, sessions revoked) in the same transaction, and payroll's
   * `finalSettlement` flag is set, so there is no half-exited person.
   */
  async completeExit(a: Actor, held: ReadonlySet<string>, userId: string) {
    await this.recheck(a, userId);
    const facePhoto = await this.tenant(a, async (tx) => {
      await this.assertMayExit(tx, a, held, userId);
      const [e] = (
        await tx.execute<{ status: string; last_working_day: string }>(
          sql`select status, last_working_day::text from hr_employment where user_id = ${userId} for update`,
        )
      ).rows;
      if (e?.status !== 'notice') throw new AppError('HR_EXIT_NOT_STARTED');
      const today = await todayFor(tx);
      if (e.last_working_day > today)
        throw new AppError('HR_EXIT_NOT_DUE', { lastWorkingDay: e.last_working_day });
      const open = (
        await tx.execute<{ label: string }>(
          sql`select label from hr_clearance_items where user_id = ${userId} and status = 'pending' order by label`,
        )
      ).rows;
      if (open.length)
        throw new AppError('HR_CLEARANCE_INCOMPLETE', { pending: open.map((x) => x.label) });

      await tx.execute(sql`
        update memberships set status = 'suspended' where user_id = ${userId} and institution_id = ${a.institutionId} and status = 'active'`);
      const face = (
        await tx.execute<{ k: string | null }>(
          sql`delete from staff_faces where user_id = ${userId} returning photo_key as k`,
        )
      ).rows[0]?.k;
      await tx.execute(sql`
        insert into staff_profiles (institution_id, user_id, archived_at) values (${a.institutionId}, ${userId}, now())
        on conflict (institution_id, user_id) do update set archived_at = now()`);
      // Signed out everywhere in THIS organization, now.
      await tx.execute(sql`
        update sessions set revoked_at = now(), revoked_reason = 'exited'
        where user_id = ${userId} and active_institution_id = ${a.institutionId} and revoked_at is null`);
      await tx.execute(sql`
        update hr_employment set status = 'exited', exited_on = ${today}::date, final_settlement = true,
          updated_by = ${a.userId}, updated_at = now()
        where user_id = ${userId}`);
      await this.audit(tx, a, 'people.archived', 'user', userId, { kind: 'staff', via: 'exit' });
      await this.audit(tx, a, 'hr.exit_completed', 'user', userId, { userId, exitedOn: today });
      return face;
    });
    if (facePhoto && this.store) await this.store.delete(facePhoto).catch(() => undefined);
    return this.exit(a, userId);
  }

  /** Brings someone who left back: membership restored (within the plan's limits), exit record cleared. */
  rehire(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      const [e] = (
        await tx.execute<{ status: string }>(
          sql`select status from hr_employment where user_id = ${userId} for update`,
        )
      ).rows;
      if (e?.status !== 'exited') throw new AppError('HR_NOT_REHIREABLE');
      const [m] = (
        await tx.execute<{ id: string; status: string }>(
          sql`select id, status from memberships where user_id = ${userId}`,
        )
      ).rows;
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      if (m.status === 'suspended') {
        await assertRoomToRestore(tx, a.institutionId, m.id);
        await tx.execute(sql`update memberships set status = 'active' where id = ${m.id}`);
      }
      await tx.execute(sql`update staff_profiles set archived_at = null where user_id = ${userId}`);
      await tx.execute(sql`
        update hr_employment set status = 'active', exit_kind = null, exit_reason = null, notice_given_on = null,
          last_working_day = null, exited_on = null, final_settlement = false, updated_by = ${a.userId}, updated_at = now()
        where user_id = ${userId}`);
      await tx.execute(sql`delete from hr_clearance_items where user_id = ${userId}`);
      await this.audit(tx, a, 'hr.rehired', 'user', userId, { userId });
      await this.audit(tx, a, 'people.restored', 'user', userId, { kind: 'staff', via: 'rehire' });
    });
  }
}

export { tenantCtx };
