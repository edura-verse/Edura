import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { accrueLateFees } from '../../fees/application/late-fees.js';
import { money } from '../../fees/application/voucher-pdf.js';
import { customFields } from '../../people/infrastructure/schema.js';
import {
  type Ask,
  asksOf,
  BUILT_INS,
  contractLabel,
  contractTerms,
  fill,
  statusWords,
  unknownPlaceholders,
} from '../domain/templates.js';
import { letters, letterTemplates } from '../infrastructure/schema.js';
import { renderLetters } from './letter-pdf.js';

type Audience = 'student' | 'staff';
export type Inputs = Partial<Record<Ask, string>>;

const longDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const maybeDate = (v: string | null | undefined) => (v ? longDate(v) : '');
const capital = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
// ponytail: a key is the title's letters and digits; a clash is refused as a conflict. Upgrade: add a numeric suffix.
const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'letter';

type Person = {
  kind: Audience;
  campusId: string;
  name: string;
  custom: Record<string, unknown>;
  own: Record<string, string>;
};

/** A template is for students or for staff; the person it is filled for must be of that kind. */
function forWhom(t: { audience: Audience }, p: { kind: Audience }) {
  if (t.audience !== p.kind)
    throw invalid(
      'templateKey',
      `that letter is for ${t.audience === 'staff' ? 'staff' : 'students'}`,
    );
}

@Injectable()
export class LettersService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  // ── Templates ────────────────────────────────────────────────────────────

  /** The built-ins (or this school's edited copy of each), then the school's own templates. */
  private async allTemplates(tx: Tx) {
    const rows = await tx.select().from(letterTemplates).where(isNull(letterTemplates.archivedAt));
    const saved = new Map(rows.map((r) => [r.key, r]));
    const shape = (
      key: string,
      t: { title: string; body: string },
      audience: Audience,
      builtIn: boolean,
    ) => ({
      key,
      title: t.title,
      audience,
      body: t.body,
      asks: asksOf(t.body),
      builtIn,
      edited: builtIn && saved.has(key),
    });
    return [
      ...BUILT_INS.map((b) => shape(b.key, saved.get(b.key) ?? b, b.audience, true)),
      ...rows
        .filter((r) => !BUILT_INS.some((b) => b.key === r.key))
        .sort((x, y) => x.title.localeCompare(y.title))
        .map((r) => shape(r.key, r, r.audience as Audience, false)),
    ];
  }

  templates(a: Actor) {
    return this.tenant(a, (tx) => this.allTemplates(tx));
  }

  /** The school's custom field definitions for one audience (live ones only). */
  private fieldDefs(tx: Tx, audience: Audience) {
    return tx
      .select({ key: customFields.key, type: customFields.type })
      .from(customFields)
      .where(and(eq(customFields.audience, audience), isNull(customFields.archivedAt)));
  }

  private async checkBody(tx: Tx, audience: Audience, body: string) {
    const bad = unknownPlaceholders(
      body,
      (await this.fieldDefs(tx, audience)).map((f) => f.key),
    );
    if (bad.length)
      throw new AppError('LETTER_TEMPLATE_INVALID', [
        { path: 'body', message: `Unknown: ${bad.join(', ')}` },
      ]);
  }

  createTemplate(a: Actor, input: { title: string; audience: Audience; body: string }) {
    return this.tenant(a, async (tx) => {
      await this.checkBody(tx, input.audience, input.body);
      const key = `custom_${slug(input.title)}`;
      // A clash with a live template is a conflict; an archived one with the same key comes back to life.
      const r = await tx.execute(sql`
        insert into letter_templates (institution_id, key, title, audience, body)
        values (${a.institutionId}, ${key}, ${input.title}, ${input.audience}, ${input.body})
        on conflict (institution_id, key) do update
          set title = excluded.title, audience = excluded.audience, body = excluded.body,
              archived_at = null, updated_at = now()
          where letter_templates.archived_at is not null
        returning key`);
      if (!r.rows.length) throw new AppError('RESOURCE_CONFLICT');
      await this.audit(tx, a, 'letters.template_saved', 'letter_template', key, {
        title: input.title,
      });
      return { key };
    });
  }

  /** Edits a custom template, or saves this school's copy of a built-in one. */
  updateTemplate(a: Actor, key: string, input: { title: string; body: string }) {
    return this.tenant(a, async (tx) => {
      const t = (await this.allTemplates(tx)).find((x) => x.key === key);
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      await this.checkBody(tx, t.audience, input.body);
      await tx.execute(sql`
        insert into letter_templates (institution_id, key, title, audience, body)
        values (${a.institutionId}, ${key}, ${input.title}, ${t.audience}, ${input.body})
        on conflict (institution_id, key) do update
          set title = excluded.title, body = excluded.body, archived_at = null, updated_at = now()`);
      await this.audit(tx, a, 'letters.template_saved', 'letter_template', key, {
        title: input.title,
      });
    });
  }

  /** A built-in key drops the school's edited copy (back to the default); a custom one is archived. */
  removeTemplate(a: Actor, key: string) {
    return this.tenant(a, async (tx) => {
      const builtIn = BUILT_INS.some((b) => b.key === key);
      const r = builtIn
        ? await tx
            .delete(letterTemplates)
            .where(eq(letterTemplates.key, key))
            .returning({ title: letterTemplates.title })
        : await tx
            .update(letterTemplates)
            .set({ archivedAt: new Date() })
            .where(and(eq(letterTemplates.key, key), isNull(letterTemplates.archivedAt)))
            .returning({ title: letterTemplates.title });
      // Restoring a built-in that was never edited is already done.
      if (!r.length && !builtIn) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(
        tx,
        a,
        builtIn ? 'letters.template_restored' : 'letters.template_archived',
        'letter_template',
        key,
        { title: r[0]?.title ?? BUILT_INS.find((b) => b.key === key)?.title },
      );
    });
  }

  // ── Filling ──────────────────────────────────────────────────────────────

  /**
   * The student or staff member a letter is for, only when the actor can see them (campus RLS for a
   * student; the member scope for staff). The letter belongs to the student's campus; for staff, to
   * the actor's campus, or at organization level to the person's first campus role (else the
   * institution's first active campus, so a letter always has a campus).
   */
  private async person(tx: Tx, a: Actor, userId: string): Promise<Person> {
    const [st] = (
      await tx.execute<{
        name: string;
        campus_id: string;
        admission_no: string | null;
        gender: string | null;
        dob: string | null;
        custom: Record<string, unknown>;
        father: string | null;
        class_name: string | null;
        section_name: string | null;
      }>(sql`
        select u.display_name as name, s.campus_id, s.admission_no, s.gender, s.date_of_birth::text as dob, s.custom,
          (select gu.display_name from guardian_links gl join users gu on gu.id = gl.guardian_user_id
             where gl.student_user_id = s.user_id
             order by (gl.relationship ilike 'father') desc, gu.display_name limit 1) as father,
          c.name as class_name, sec.name as section_name
        from students s
        join users u on u.id = s.user_id
        left join classes c on c.id = coalesce(
          (select e.class_id from class_enrolments e join academic_sessions x on x.id = e.session_id
             where e.student_user_id = s.user_id
             order by (e.status = 'enrolled' and x.is_current) desc, x.starts_on desc limit 1),
          s.placement_class_id)
        left join sections sec on sec.id = c.section_id
        where s.user_id = ${userId}`)
    ).rows;
    if (st)
      return {
        kind: 'student',
        campusId: st.campus_id,
        name: st.name,
        custom: st.custom,
        own: {
          admission_no: st.admission_no ?? '',
          gender: capital(st.gender),
          date_of_birth: maybeDate(st.dob),
          father_name: st.father ?? '',
          class: st.class_name
            ? `${st.class_name}${st.section_name ? ` (${st.section_name})` : ''}`
            : '',
        },
      };

    const [sf] = (
      await tx.execute<{
        name: string;
        employee_id: string | null;
        designation: string | null;
        joined_on: string | null;
        custom: Record<string, unknown> | null;
      }>(sql`
        select u.display_name as name, p.employee_id, p.designation, p.joined_on::text as joined_on, p.custom
        from memberships m
        join users u on u.id = m.user_id
        left join staff_profiles p on p.institution_id = m.institution_id and p.user_id = m.user_id
        where m.user_id = ${userId} and ${memberInScope('m')}
          and exists (select 1 from membership_roles mr
                      join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                      where mr.membership_id = m.id and r.key not in ('student', 'guardian'))`)
    ).rows;
    if (!sf) throw new AppError('RESOURCE_NOT_FOUND');
    const campusId =
      'campusId' in a.campus
        ? a.campus.campusId
        : ((
            await tx.execute<{ campus_id: string }>(sql`
              select mr.campus_id from membership_roles mr join memberships m on m.id = mr.membership_id
              where m.user_id = ${userId} and mr.campus_id is not null order by mr.campus_id limit 1`)
          ).rows[0]?.campus_id ??
          // Only organization-wide roles: the letter still needs a campus to be seen from.
          (
            await tx.execute<{ id: string }>(
              sql`select id from campuses where status = 'active' order by created_at, id limit 1`,
            )
          ).rows[0]?.id);
    if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
    return {
      kind: 'staff',
      campusId,
      name: sf.name,
      custom: sf.custom ?? {},
      own: {
        employee_id: sf.employee_id ?? '',
        designation: sf.designation ?? '',
        joined_on: maybeDate(sf.joined_on),
      },
    };
  }

  /** os-s3: a staff member's department, manager, contract and latest approved leave, as letter text. */
  private async hrValues(tx: Tx, userId: string): Promise<Record<string, string>> {
    const [e] = (
      await tx.execute<{
        department: string | null;
        manager: string | null;
        status: string | null;
        contract_type: string | null;
        contract_start: string | null;
        contract_end: string | null;
        probation_end: string | null;
      }>(sql`
        select p.department, mgr.display_name as manager, e.status, e.contract_type, e.contract_start::text,
          e.contract_end::text, e.probation_end::text
        from users u
        left join staff_profiles p on p.user_id = u.id
        left join hr_employment e on e.user_id = u.id
        left join users mgr on mgr.id = e.reporting_manager_user_id
        where u.id = ${userId}`)
    ).rows;
    const [lv] = (
      await tx.execute<{ type_name: string; from_date: string; to_date: string; days: number }>(sql`
        select t.name as type_name, a.from_date::text, a.to_date::text, a.days::float8 as days
        from leave_applications a join leave_types t on t.id = a.leave_type_id
        where a.user_id = ${userId} and a.status = 'approved' order by a.from_date desc limit 1`)
    ).rows;
    return {
      department: e?.department ?? '',
      reporting_manager: e?.manager ?? '',
      employment_status: statusWords(e?.status),
      contract_type: contractLabel(e?.contract_type),
      contract_start: maybeDate(e?.contract_start),
      contract_end: maybeDate(e?.contract_end),
      probation_end: maybeDate(e?.probation_end),
      contract_terms: contractTerms(
        {
          type: e?.contract_type ?? null,
          start: e?.contract_start ?? null,
          end: e?.contract_end ?? null,
          probationEnd: e?.probation_end ?? null,
        },
        longDate,
      ),
      leave_type: lv?.type_name ?? '',
      leave_from: maybeDate(lv?.from_date),
      leave_to: maybeDate(lv?.to_date),
      leave_days: lv ? String(lv.days) : '',
    };
  }

  /** Every placeholder's text for one person. `serial` stays a placeholder until the letter is issued. */
  private async values(tx: Tx, a: Actor, p: Person, userId: string, inputs: Inputs) {
    const [sch] = (
      await tx.execute<{ school: string; campus: string | null }>(sql`
        select coalesce(st.display_name, i.legal_name) as school,
          (select c.name from campuses c where c.id = ${p.campusId}) as campus
        from institutions i left join institution_settings st on st.institution_id = i.id
        where i.id = ${a.institutionId}`)
    ).rows;
    let feesStatus = '';
    if (p.kind === 'student') {
      await accrueLateFees(tx, sql`and v.student_user_id = ${userId}`);
      const [f] = (
        await tx.execute<{ due: number }>(sql`
          select coalesce(sum(greatest(balance_minor, 0)), 0)::int as due
          from fee_voucher_balances where student_user_id = ${userId}`)
      ).rows;
      feesStatus = f?.due ? `${money(f.due)} is outstanding` : 'all fees are paid';
    }
    const custom: Record<string, string> = {};
    for (const f of await this.fieldDefs(tx, p.kind)) {
      const v = p.custom[f.key];
      custom[`custom.${f.key}`] =
        v === undefined || v === null
          ? ''
          : typeof v === 'boolean'
            ? v
              ? 'Yes'
              : 'No'
            : f.type === 'date'
              ? longDate(String(v))
              : String(v);
    }
    const hr = p.kind === 'staff' ? await this.hrValues(tx, userId) : {};
    return {
      name: p.name,
      ...p.own,
      ...hr,
      fees_status: feesStatus,
      school: sch?.school ?? '',
      campus: sch?.campus ?? '',
      today: longDate(await todayFor(tx)),
      serial: '{{serial}}',
      reason: inputs.reason ?? '',
      conduct: inputs.conduct ?? '',
      leaving_date: maybeDate(inputs.leaving_date),
      note: inputs.note ?? '',
      new_designation: inputs.new_designation ?? '',
      effective_date: maybeDate(inputs.effective_date),
      new_contract_end: maybeDate(inputs.new_contract_end),
      ...custom,
    };
  }

  /** The letter text for a person, filled from the template and what the issuer typed. Nothing is saved. */
  preview(a: Actor, input: { templateKey: string; userId: string; inputs: Inputs }) {
    return this.tenant(a, async (tx) => {
      const t = (await this.allTemplates(tx)).find((x) => x.key === input.templateKey);
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      const p = await this.person(tx, a, input.userId);
      forWhom(t, p);
      return {
        title: t.title,
        body: fill(t.body, await this.values(tx, a, p, input.userId, input.inputs)),
      };
    });
  }

  // ── Issued letters ───────────────────────────────────────────────────────

  /** Next number for this organization and year, in Pakistan time: LTR-2026-0001. */
  private async nextSerial(tx: Tx, a: Actor) {
    const year = Number(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric' }).format(
        new Date(),
      ),
    );
    const [r] = (
      await tx.execute<{ last: number }>(sql`
        insert into letter_counters (institution_id, year, last) values (${a.institutionId}, ${year}, 1)
        on conflict (institution_id, year) do update set last = letter_counters.last + 1 returning last`)
    ).rows;
    return `LTR-${year}-${String(r?.last ?? 1).padStart(4, '0')}`;
  }

  issue(a: Actor, input: { templateKey: string; userId: string; title: string; body: string }) {
    return this.tenant(a, async (tx) => {
      const p = await this.person(tx, a, input.userId);
      const t = (await this.allTemplates(tx)).find((x) => x.key === input.templateKey);
      if (!t) throw invalid('templateKey', 'unknown letter template');
      if (t.audience !== p.kind)
        throw invalid(
          'templateKey',
          `that letter is for ${t.audience === 'staff' ? 'staff' : 'students'}`,
        );
      const serial = await this.nextSerial(tx, a);
      const [row] = await tx
        .insert(letters)
        .values({
          institutionId: a.institutionId,
          // Set from the person, never left to the session: at organization level the default is none.
          campusId: p.campusId,
          userId: input.userId,
          templateKey: input.templateKey,
          title: input.title,
          // {{serial}} is the one token filled here, because its value exists only now (the preview
          // leaves it in). The rest of the issuer's text is stored as written, never read as placeholders.
          body: input.body.replace(/\{\{\s*serial\s*\}\}/g, serial),
          serial,
          issuedBy: a.userId,
        })
        .returning({ id: letters.id });
      if (!row) throw new AppError('INTERNAL_ERROR');
      await this.audit(tx, a, 'letters.issued', 'letter', row.id, {
        title: input.title,
        serial,
        name: p.name,
        studentUserId: input.userId,
      });
      return { id: row.id, serial };
    });
  }

  /** A person's letters, newest first. `family` limits it to the non-revoked ones. */
  listFor(a: Actor, userId: string, family = false) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        title: string;
        serial: string;
        issued_at: Date;
        issued_by: string | null;
        revoked_at: Date | null;
        template_key: string;
      }>(sql`
        select l.id, l.title, l.serial, l.issued_at, u.display_name as issued_by, l.revoked_at, l.template_key
        from letters l left join users u on u.id = l.issued_by
        where l.user_id = ${userId} ${family ? sql`and l.revoked_at is null` : sql``}
        order by l.issued_at desc, l.serial desc`);
      return r.rows.map((x) => ({
        id: x.id,
        title: x.title,
        serial: x.serial,
        issuedAt: x.issued_at,
        issuedBy: x.issued_by,
        revokedAt: x.revoked_at,
        templateKey: x.template_key,
      }));
    });
  }

  /** A student's (or their own) letters for a family member; anyone else's child is not found. */
  async forFamily(a: Actor, studentId: string) {
    const linked = await this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        select 1 where ${studentId}::uuid = ${a.userId}::uuid
          or exists (select 1 from guardian_links gl
                     where gl.guardian_user_id = ${a.userId} and gl.student_user_id = ${studentId})`);
      return r.rows.length > 0;
    });
    if (!linked) throw new AppError('RESOURCE_NOT_FOUND');
    return this.listFor(a, studentId, true);
  }

  async revoke(a: Actor, id: string) {
    await this.tenant(a, async (tx) => {
      const [l] = await tx
        .select({ serial: letters.serial, revokedAt: letters.revokedAt })
        .from(letters)
        .where(eq(letters.id, id));
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      if (l.revokedAt) return; // already revoked
      await tx
        .update(letters)
        .set({ revokedAt: new Date(), revokedBy: a.userId })
        .where(eq(letters.id, id));
      await this.audit(tx, a, 'letters.revoked', 'letter', id, { serial: l.serial });
    });
  }

  /**
   * The letter as a PDF. An issuer sees any letter in their scope (a revoked one is stamped); the
   * person it is for, or their guardian, only a letter that has not been revoked. The data is read
   * inside the tenant transaction and the PDF drawn after it, so drawing never holds a connection.
   */
  async pdf(a: Actor, id: string, issuer: boolean) {
    const { l, set } = await this.tenant(a, async (tx) => {
      const [l] = (
        await tx.execute<{
          title: string;
          body: string;
          serial: string;
          issued_on: string;
          revoked: boolean;
        }>(sql`
          select l.title, l.body, l.serial, (l.issued_at at time zone 'Asia/Karachi')::date::text as issued_on,
            l.revoked_at is not null as revoked
          from letters l
          where l.id = ${id}
            and (${issuer} or (l.revoked_at is null and (l.user_id = ${a.userId}
              or exists (select 1 from guardian_links gl
                         where gl.guardian_user_id = ${a.userId} and gl.student_user_id = l.user_id))))`)
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      // Letterhead: the same query as the fee voucher's.
      const [set] = (
        await tx.execute<{
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          brand_color: string | null;
          logo: Buffer | null;
        }>(sql`
          select coalesce(st.display_name, i.legal_name) as name, st.address, st.phone, st.email, st.brand_color, st.logo
          from institutions i left join institution_settings st on st.institution_id = i.id
          where i.id = ${a.institutionId}`)
      ).rows;
      return { l, set };
    });
    const file = await renderLetters(
      {
        name: set?.name ?? 'Organization',
        address: set?.address ?? null,
        phone: set?.phone ?? null,
        email: set?.email ?? null,
        brandColor: set?.brand_color ?? null,
        logo: set?.logo ?? null,
      },
      [
        {
          title: l.title,
          body: l.body,
          serial: l.serial,
          issuedOn: longDate(l.issued_on),
          revoked: l.revoked,
        },
      ],
    );
    return { file, name: `${l.serial}.pdf` };
  }
}
