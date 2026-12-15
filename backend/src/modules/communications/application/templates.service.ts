import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { BUILTIN_TEMPLATES } from '../domain/builtin-templates.js';
import {
  checkBody,
  PLACEHOLDER_HELP,
  placeholdersOf,
  whatsappShapeProblem,
} from '../domain/placeholders.js';

export interface TemplateInput {
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  purpose: string;
  name: string;
  language: 'en' | 'ur';
  subject?: string | null;
  body: string;
  providerTemplate?: string | null;
  providerStatus?: 'draft' | 'submitted' | 'approved' | 'rejected' | null;
}

const bad = (path: string, message: string) =>
  new AppError('COMMS_TEMPLATE_INVALID', [{ path, message }]);

/** Throws COMMS_TEMPLATE_INVALID with a message a person can act on. */
export function assertTemplate(t: TemplateInput): void {
  const p = checkBody(t.body);
  if (p.unknown.length)
    throw bad('body', `Unknown placeholder: ${p.unknown.map((n) => `{${n}}`).join(', ')}`);
  if (p.unbalanced)
    throw bad('body', 'A "{" or "}" does not close. Write placeholders like {recipient_name}.');
  if (t.subject) {
    const s = checkBody(t.subject);
    if (s.unknown.length || s.unbalanced)
      throw bad(
        'subject',
        `The subject has an unknown or unclosed placeholder${s.unknown.length ? `: ${s.unknown.map((n) => `{${n}}`).join(', ')}` : ''}`,
      );
  }
  if (t.channel === 'email' && !t.subject?.trim())
    throw bad('subject', 'An email template needs a subject.');
  if (t.channel === 'whatsapp') {
    if (!t.providerTemplate)
      throw bad(
        'providerTemplate',
        'Enter the template name exactly as it appears in WhatsApp Manager.',
      );
    const shape = whatsappShapeProblem(t.body);
    if (shape) throw bad('body', shape);
  }
}

@Injectable()
export class TemplatesService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Built-in wording, the placeholders you may use, and this institute's own templates. */
  list(a: Actor, includeArchived = false) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          id: string;
          channel: string;
          purpose: string;
          name: string;
          language: string;
          subject: string | null;
          body: string;
          variables: string[];
          provider_template: string | null;
          provider_status: string | null;
          archived_at: string | null;
        }>(sql`
          select id, channel, purpose, name, language, subject, body, variables, provider_template, provider_status, archived_at::text
          from message_templates ${includeArchived ? sql`` : sql`where archived_at is null`}
          order by channel, name`)
      ).rows;
      return {
        templates: rows.map((r) => ({
          id: r.id,
          channel: r.channel,
          purpose: r.purpose,
          name: r.name,
          language: r.language,
          subject: r.subject,
          body: r.body,
          variables: r.variables,
          providerTemplate: r.provider_template,
          providerStatus: r.provider_status,
          archived: r.archived_at !== null,
        })),
        builtin: BUILTIN_TEMPLATES,
        placeholders: Object.entries(PLACEHOLDER_HELP).map(([name, help]) => ({ name, help })),
      };
    });
  }

  create(a: Actor, t: TemplateInput) {
    assertTemplate(t);
    return this.tenant(a, async (tx) => {
      try {
        const r = await tx.execute<{ id: string }>(sql`
          insert into message_templates (institution_id, channel, purpose, name, language, subject, body, variables,
            provider_template, provider_status, created_by)
          values (${a.institutionId}, ${t.channel}, ${t.purpose}, ${t.name}, ${t.language}, ${t.subject ?? null}, ${t.body},
            ${sql`array[${sql.join(
              placeholdersOf(t.body).map((x) => sql`${x}`),
              sql`, `,
            )}]::text[]`},
            ${t.providerTemplate ?? null}, ${t.channel === 'whatsapp' ? (t.providerStatus ?? 'draft') : null}, ${a.userId})
          returning id`);
        const id = r.rows[0]?.id as string;
        await this.audit(tx, a, 'comms.template_created', 'message_template', id, {
          channel: t.channel,
          name: t.name,
        });
        return { id };
      } catch (e) {
        if (pgConstraint(e) === 'message_templates_name') throw new AppError('RESOURCE_CONFLICT');
        throw e;
      }
    });
  }

  update(a: Actor, id: string, t: TemplateInput) {
    assertTemplate(t);
    return this.tenant(a, async (tx) => {
      try {
        const r = await tx.execute<{ id: string }>(sql`
          update message_templates set channel = ${t.channel}, purpose = ${t.purpose}, name = ${t.name}, language = ${t.language},
            subject = ${t.subject ?? null}, body = ${t.body},
            variables = ${sql`array[${sql.join(
              placeholdersOf(t.body).map((x) => sql`${x}`),
              sql`, `,
            )}]::text[]`},
            provider_template = ${t.providerTemplate ?? null},
            provider_status = ${t.channel === 'whatsapp' ? (t.providerStatus ?? 'draft') : null}, updated_at = now()
          where id = ${id} returning id`);
        if (!r.rows[0]) throw new AppError('RESOURCE_NOT_FOUND');
        await this.audit(tx, a, 'comms.template_updated', 'message_template', id, {
          channel: t.channel,
          name: t.name,
          providerStatus: t.providerStatus,
        });
      } catch (e) {
        if (pgConstraint(e) === 'message_templates_name') throw new AppError('RESOURCE_CONFLICT');
        throw e;
      }
    });
  }

  archive(a: Actor, id: string, archived: boolean) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        update message_templates set archived_at = ${archived ? sql`now()` : sql`null`}, updated_at = now()
        where id = ${id} returning id`);
      if (!r.rows[0]) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(
        tx,
        a,
        archived ? 'comms.template_archived' : 'comms.template_restored',
        'message_template',
        id,
      );
    });
  }
}
