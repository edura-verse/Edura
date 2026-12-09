import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import {
  type CertText,
  type Fields,
  type Look,
  renderCertificates,
  TEMPLATES,
  templateByKey,
} from './certificate-pdf.js';

/** Who is issuing: `manage` (results:manage) may certify any student of the campus; others only their classes' students. */
export type Issuer = Actor & { manage: boolean };

export const KINDS = [
  'merit',
  'attendance',
  'sports',
  'completion',
  'position',
  'participation',
  'custom',
] as const;

export interface IssueInput {
  kind: (typeof KINDS)[number];
  templateKey?: string;
  designId?: string;
  body?: string | null;
  issuedOn?: string;
  classId?: string;
  items: { studentUserId: string; title: string }[];
}

export interface DesignInput {
  name: string;
  fileId: string;
  orientation: 'landscape' | 'portrait';
  fields: Fields;
}

/** Students enrolled in a class this person teaches (class teacher or a subject teacher). */
const taught = (userId: string) => sql`
  select ce.student_user_id from class_enrolments ce join classes c on c.id = ce.class_id
  where ce.status = 'enrolled' and (c.class_teacher_user_id = ${userId}
    or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${userId}))`;
const enrolled = sql`select student_user_id from class_enrolments where status = 'enrolled'`;
const inScope = (s: Issuer, col: SQL) =>
  s.manage ? sql`${col} in (${enrolled})` : sql`${col} in (${taught(s.userId)})`;

const dateText = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const serial = () =>
  `CRT-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;

type Row = {
  id: string;
  student_user_id: string;
  student: string;
  title: string;
  body: string | null;
  issued_on: string;
  serial: string;
  template_key: string | null;
  design_id: string | null;
};

@Injectable()
export class CertificatesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  templates() {
    return TEMPLATES;
  }

  // ── Designs ────────────────────────────────────────────────────────────

  designs(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            name: string;
            fileId: string;
            orientation: string;
            fields: Fields;
          }>(sql`
          select id, name, file_id as "fileId", orientation, fields from certificate_designs
          where archived_at is null order by created_at desc`)
        ).rows,
    );
  }

  /** The background must be an image of this campus (uploaded through POST /files). */
  private async image(tx: Tx, fileId: string) {
    const [f] = (
      await tx.execute<{ kind: string; storage_key: string }>(
        sql`select kind, storage_key from files where id = ${fileId}`,
      )
    ).rows;
    if (!f) throw new AppError('RESOURCE_NOT_FOUND');
    if (f.kind !== 'image') throw invalid('fileId', 'upload a PNG or JPEG picture');
    return f.storage_key;
  }

  private async bytes(key: string) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const b = await this.store.get(key);
    if (!b) throw new AppError('RESOURCE_NOT_FOUND');
    return b;
  }

  createDesign(a: Actor, d: DesignInput) {
    return this.tenant(a, async (tx) => {
      await this.image(tx, d.fileId);
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into certificate_designs (institution_id, campus_id, name, file_id, orientation, fields, created_by)
          select ${a.institutionId}, f.campus_id, ${d.name}, f.id, ${d.orientation}, ${JSON.stringify(d.fields)}::jsonb, ${a.userId}
          from files f where f.id = ${d.fileId} returning id`)
      ).rows;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'certificate_design.created',
        entityType: 'certificate_design',
        entityId: r?.id,
      });
      return { id: (r as { id: string }).id };
    });
  }

  updateDesign(a: Actor, id: string, d: Partial<DesignInput>) {
    return this.tenant(a, async (tx) => {
      if (d.fileId) await this.image(tx, d.fileId);
      const r = await tx.execute(sql`
        update certificate_designs set
          name = coalesce(${d.name ?? null}, name),
          file_id = coalesce(${d.fileId ?? null}::uuid, file_id),
          orientation = coalesce(${d.orientation ?? null}, orientation),
          fields = coalesce(${d.fields ? JSON.stringify(d.fields) : null}::jsonb, fields)
        where id = ${id} and archived_at is null returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    });
  }

  /** Archived, not deleted: certificates already issued with it keep printing. */
  archiveDesign(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`update certificate_designs set archived_at = now() where id = ${id} and archived_at is null returning id`,
      );
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'certificate_design.archived',
        entityType: 'certificate_design',
        entityId: id,
      });
    });
  }

  /** A sample of a design that is not saved yet, so the admin sees exactly what will print. */
  async previewDesign(a: Actor, d: Omit<DesignInput, 'name'>) {
    const [key, school] = await this.tenant(a, async (tx) =>
      Promise.all([this.image(tx, d.fileId), this.school(tx)]),
    );
    const background = await this.bytes(key);
    return {
      file: await renderCertificates([
        {
          text: sample(school.name),
          look: { design: { background, orientation: d.orientation, fields: d.fields } },
        },
      ]),
      name: 'certificate-design-preview.pdf',
    };
  }

  async previewTemplate(a: Actor, key: string) {
    const t = templateByKey(key);
    if (!t) throw new AppError('RESOURCE_NOT_FOUND');
    const school = await this.tenant(a, (tx) => this.school(tx));
    return {
      file: await renderCertificates([
        { text: sample(school.name), look: { template: t, logo: school.logo } },
      ]),
      name: `${key}.pdf`,
    };
  }

  // ── Settings ───────────────────────────────────────────────────────────

  settings(a: Actor) {
    return this.tenant(a, async (tx) => ({ defaultTemplate: (await this.school(tx)).template }));
  }

  setSettings(a: Actor, input: { defaultTemplate: string }) {
    if (!templateByKey(input.defaultTemplate)) throw invalid('defaultTemplate', 'no such template');
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`
        insert into institution_settings (institution_id, certificate_template)
        values (${a.institutionId}, ${input.defaultTemplate})
        on conflict (institution_id) do update set certificate_template = excluded.certificate_template, updated_at = now()`);
    });
  }

  private async school(tx: Tx) {
    const [s] = (
      await tx.execute<{ name: string; logo: Buffer | null; template: string | null }>(sql`
        select coalesce(s.display_name, i.legal_name) as name, s.logo, s.certificate_template as template
        from institutions i left join institution_settings s on s.institution_id = i.id
        where i.id = current_setting('app.tenant_id')::uuid`)
    ).rows;
    return {
      name: s?.name ?? '',
      logo: s?.logo ?? null,
      template: s?.template ?? 'classic-navy',
    };
  }

  // ── Issuing ────────────────────────────────────────────────────────────

  issue(s: Issuer, input: IssueInput) {
    if (!input.templateKey === !input.designId)
      throw invalid('templateKey', 'choose a template or one of your designs');
    if (input.templateKey && !templateByKey(input.templateKey))
      throw invalid('templateKey', 'no such template');
    const ids = [...new Set(input.items.map((i) => i.studentUserId))];
    if (ids.length !== input.items.length) throw invalid('items', 'a student is listed twice');
    return this.tenant(s, async (tx) => {
      if (input.designId) {
        const d = await tx.execute(
          sql`select 1 from certificate_designs where id = ${input.designId} and archived_at is null`,
        );
        if (!d.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      }
      if (input.classId) {
        const c = await tx.execute(sql`select 1 from classes where id = ${input.classId}`);
        if (!c.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      }
      // Every student must be one this person may certify; their enrolment gives the campus.
      const ok = (
        await tx.execute<{ id: string; campus_id: string }>(sql`
          select distinct on (ce.student_user_id) ce.student_user_id as id, ce.campus_id from class_enrolments ce
          where ce.status = 'enrolled' and ce.student_user_id in (${inList(ids)})
            and ${inScope(s, sql`ce.student_user_id`)}
          order by ce.student_user_id, (ce.class_id = ${input.classId ?? null}) desc nulls last`)
      ).rows;
      const campus = new Map(ok.map((r) => [r.id, r.campus_id]));
      if (campus.size !== ids.length) throw new AppError('RESOURCE_NOT_FOUND');
      const issuedOn = input.issuedOn ?? new Date().toISOString().slice(0, 10);
      const out: string[] = [];
      for (const item of input.items) {
        const [r] = (
          await tx.execute<{ id: string }>(sql`
            insert into certificates (institution_id, campus_id, student_user_id, class_id, kind, title, body,
              template_key, design_id, issued_on, serial, issued_by)
            values (${s.institutionId}, ${campus.get(item.studentUserId)}, ${item.studentUserId}, ${input.classId ?? null},
              ${input.kind}, ${item.title}, ${input.body?.trim() || null}, ${input.templateKey ?? null},
              ${input.designId ?? null}, ${issuedOn}, ${serial()}, ${s.userId})
            returning id`)
        ).rows;
        out.push((r as { id: string }).id);
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'certificate.issued',
        entityType: 'certificate',
        entityId: out[0],
        meta: { count: out.length, kind: input.kind },
      });
      return { ids: out };
    });
  }

  list(s: Issuer, f: { classId?: string; studentId?: string }) {
    return this.tenant(
      s,
      async (tx) =>
        (
          await tx.execute(sql`
          select c.id, c.student_user_id as "studentUserId", u.display_name as student, c.class_id as "classId",
            k.name as "className", c.kind, c.title, c.issued_on::text as "issuedOn", c.serial,
            c.template_key as "templateKey", d.name as "designName", ib.display_name as "issuedBy",
            c.revoked_at is not null as revoked
          from certificates c join users u on u.id = c.student_user_id join users ib on ib.id = c.issued_by
          left join classes k on k.id = c.class_id left join certificate_designs d on d.id = c.design_id
          where ${inScope(s, sql`c.student_user_id`)}
            ${f.classId ? sql`and c.class_id = ${f.classId}` : sql``}
            ${f.studentId ? sql`and c.student_user_id = ${f.studentId}` : sql``}
          order by c.created_at desc limit 500`)
        ).rows,
    );
  }

  /** A student's own certificates, or a guardian's linked child's. Revoked ones are hidden. */
  mine(a: Actor, studentId?: string) {
    return this.tenant(a, async (tx) => {
      const who = studentId ?? a.userId;
      if (who !== a.userId && !(await this.guards(tx, a.userId, who)))
        throw new AppError('RESOURCE_NOT_FOUND');
      return (
        await tx.execute(sql`
          select c.id, c.kind, c.title, c.issued_on::text as "issuedOn", c.serial
          from certificates c where c.student_user_id = ${who} and c.revoked_at is null
          order by c.issued_on desc, c.created_at desc`)
      ).rows;
    });
  }

  private async guards(tx: Tx, guardian: string, student: string) {
    return (
      (
        await tx.execute(
          sql`select 1 from guardian_links where guardian_user_id = ${guardian} and student_user_id = ${student}`,
        )
      ).rows.length > 0
    );
  }

  revoke(s: Issuer, id: string) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute(sql`
        update certificates set revoked_at = now(), revoked_by = ${s.userId}
        where id = ${id} and revoked_at is null and ${inScope(s, sql`student_user_id`)} returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'certificate.revoked',
        entityType: 'certificate',
        entityId: id,
      });
    });
  }

  /**
   * The PDF of one or more certificates. Staff (`issuer`) get those in their scope, revoked included;
   * otherwise only the student's own or their linked child's, and never a revoked one.
   */
  async pdf(a: Actor, ids: string[], issuer: Issuer | null) {
    const { rows, school, designs } = await this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<Row>(sql`
          select c.id, c.student_user_id, u.display_name as student, c.title, c.body, c.issued_on::text as issued_on,
            c.serial, c.template_key, c.design_id
          from certificates c join users u on u.id = c.student_user_id
          where c.id in (${inList(ids)}) and (${issuer ? inScope(issuer, sql`c.student_user_id`) : sql`false`}
            or (c.revoked_at is null and (c.student_user_id = ${a.userId} or c.student_user_id in
                  (select student_user_id from guardian_links where guardian_user_id = ${a.userId}))))`)
      ).rows;
      if (rows.length !== ids.length) throw new AppError('RESOURCE_NOT_FOUND');
      const designIds = [...new Set(rows.map((r) => r.design_id).filter((x): x is string => !!x))];
      const designs = designIds.length
        ? (
            await tx.execute<{
              id: string;
              orientation: 'landscape' | 'portrait';
              fields: Fields;
              storage_key: string;
            }>(sql`
              select d.id, d.orientation, d.fields, f.storage_key from certificate_designs d
              join files f on f.id = d.file_id where d.id in (${inList(designIds)})`)
          ).rows
        : [];
      return { rows, school: await this.school(tx), designs };
    });
    const backgrounds = new Map<string, Buffer>();
    for (const d of designs) backgrounds.set(d.id, await this.bytes(d.storage_key));
    const order = new Map(ids.map((id, i) => [id, i]));
    rows.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    const pages = rows.map((r) => {
      const d = designs.find((x) => x.id === r.design_id);
      const look: Look = d
        ? {
            design: {
              background: backgrounds.get(d.id) as Buffer,
              orientation: d.orientation,
              fields: d.fields,
            },
          }
        : {
            template: templateByKey(r.template_key ?? '') ?? (TEMPLATES[0] as never),
            logo: school.logo,
          };
      const text: CertText = {
        school: school.name,
        student: r.student,
        title: r.title,
        body: r.body,
        date: dateText(r.issued_on),
        serial: r.serial,
      };
      return { text, look };
    });
    const one = rows.length === 1 ? rows[0] : null;
    return {
      file: await renderCertificates(pages),
      name: one ? `certificate-${one.serial}.pdf` : 'certificates.pdf',
    };
  }

  /** A pathway certificate as a PDF, in the school's default template. Access is checked by the caller. */
  async pathwayPdf(
    a: Actor,
    c: { serial: string; student: string; pathway: string; grade: number | null; issuedAt: string },
  ) {
    const school = await this.tenant(a, (tx) => this.school(tx));
    const t = templateByKey(school.template) ?? (TEMPLATES[0] as never);
    return {
      file: await renderCertificates([
        {
          text: {
            school: school.name,
            student: c.student,
            title: 'Certificate of Completion',
            body: `For completing the pathway "${c.pathway}"${c.grade === null ? '' : ` with an average grade of ${c.grade}%`}.`,
            date: dateText(c.issuedAt.slice(0, 10)),
            serial: c.serial,
          },
          look: { template: t, logo: school.logo },
        },
      ]),
      name: `certificate-${c.serial}.pdf`,
    };
  }
}

const sample = (school: string): CertText => ({
  school,
  student: 'Student Name',
  title: 'Certificate of Merit',
  body: 'For outstanding performance this term.',
  date: dateText(new Date().toISOString().slice(0, 10)),
  serial: 'SAMPLE',
});
