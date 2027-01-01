import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit } from '../../../platform/audit/audit.js';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { pgConstraint } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { uuid } from '../../academics/http/schemas.js';
import {
  cleanSettings,
  type FieldType,
  keyFromLabel,
  loadFields,
  MAX_FIELDS,
} from '../domain/custom-fields.js';
import { customFields } from '../infrastructure/schema.js';

const audience = z.enum(['student', 'staff']);
const option = z.string().trim().min(1).max(60);
const create = z
  .object({
    audience,
    label: z.string().trim().min(1).max(60),
    type: z.enum(['text', 'number', 'date', 'boolean', 'choice']),
    options: z.array(option).max(30).default([]),
    // The setup form sends the options as one per line.
    optionsText: z
      .string()
      .max(3000)
      .transform((t) =>
        t
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      )
      .pipe(z.array(option).max(30))
      .optional(),
    required: z.boolean().default(false),
    settings: z.record(z.string(), z.unknown()).default({}),
  })
  .transform(({ optionsText, ...b }) => ({
    ...b,
    options: optionsText?.length ? optionsText : b.options,
  }))
  .refine((b) => b.type !== 'choice' || b.options.length >= 2, {
    path: ['options'],
    message: 'a choice needs at least two options',
  });
const patch = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  options: z.array(option).max(30).optional(),
  required: z.boolean().optional(),
  position: z.number().int().min(0).max(100).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
const listQ = z.object({ audience, all: z.literal('1').optional() });

@Controller('custom-fields')
export class CustomFieldsController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @RequirePermission('people:read')
  @Get()
  list(@Auth() a: AuthContext, @Query() q: unknown) {
    const { audience: aud, all } = listQ.parse(q);
    // Only whoever sets the fields up sees the archived ones.
    return this.db.withTenant(tenantCtx(actorOf(a)), (tx) =>
      loadFields(tx, aud, all === '1' && a.permissions.has('settings:manage')),
    );
  }

  @RequirePermission('settings:manage')
  @Post()
  @HttpCode(201)
  async create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = create.parse(raw);
    const settings = cleanSettings(b.type, b.settings);
    const actor = actorOf(a);
    // Labels with no a-z0-9 at all (Urdu, say) get a random key so two of them never collide.
    const base = keyFromLabel(b.label);
    const key = base === 'f_' ? `f_${randomBytes(3).toString('hex')}` : base;
    return this.db.withTenant(tenantCtx(actor), async (tx) => {
      await this.assertRoom(tx, b.audience);
      // New fields go last.
      const [last] = await tx
        .select({ p: sql<number>`coalesce(max(${customFields.position}), -1)::int` })
        .from(customFields)
        .where(eq(customFields.audience, b.audience));
      try {
        const [row] = await tx
          .insert(customFields)
          .values({
            institutionId: actor.institutionId,
            audience: b.audience,
            key,
            label: b.label,
            type: b.type,
            options: b.type === 'choice' ? b.options : [],
            settings,
            required: b.required,
            position: Math.min((last?.p ?? -1) + 1, 100),
          })
          .returning({ id: customFields.id });
        if (!row) throw new Error('custom field insert failed');
        await this.audit(tx, a, 'custom_fields.saved', row.id, b.label);
        return { id: row.id, key };
      } catch (e) {
        if (pgConstraint(e) === 'custom_fields_key') throw new AppError('RESOURCE_CONFLICT');
        throw e;
      }
    });
  }

  /** Type and key never change: values already saved depend on them. */
  @RequirePermission('settings:manage')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = patch.parse(raw);
    await this.db.withTenant(tenantCtx(actorOf(a)), async (tx) => {
      const f = await this.find(tx, uuid.parse(id));
      if (b.options && f.type !== 'choice') throw invalid('options', 'only a choice has options');
      if (b.options && b.options.length < 2)
        throw invalid('options', 'a choice needs at least two options');
      if (!Object.keys(b).length) return;
      const set = b.settings
        ? { ...b, settings: cleanSettings(f.type as FieldType, b.settings) }
        : b;
      await tx.update(customFields).set(set).where(eq(customFields.id, f.id));
      await this.audit(tx, a, 'custom_fields.saved', f.id, b.label ?? f.label);
    });
  }

  @RequirePermission('settings:manage')
  @Post(':id/archive')
  @HttpCode(204)
  archive(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.setArchived(a, id, true);
  }

  @RequirePermission('settings:manage')
  @Post(':id/restore')
  @HttpCode(204)
  restore(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.setArchived(a, id, false);
  }

  private setArchived(a: AuthContext, id: string, archived: boolean) {
    return this.db.withTenant(tenantCtx(actorOf(a)), async (tx) => {
      const f = await this.find(tx, uuid.parse(id));
      if (!archived) await this.assertRoom(tx, f.audience as 'student' | 'staff');
      await tx
        .update(customFields)
        .set({ archivedAt: archived ? new Date() : null })
        .where(eq(customFields.id, f.id));
      await this.audit(
        tx,
        a,
        archived ? 'custom_fields.archived' : 'custom_fields.restored',
        f.id,
        f.label,
      );
    });
  }

  private async find(tx: Tx, id: string) {
    const [f] = await tx.select().from(customFields).where(eq(customFields.id, id));
    if (!f) throw new AppError('RESOURCE_NOT_FOUND');
    return f;
  }

  private async assertRoom(tx: Tx, aud: 'student' | 'staff') {
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(customFields)
      .where(and(eq(customFields.audience, aud), isNull(customFields.archivedAt)));
    if ((n?.n ?? 0) >= MAX_FIELDS) throw new AppError('RESOURCE_CONFLICT');
  }

  private audit(tx: Tx, a: AuthContext, action: string, id: string, label: string) {
    return recordAudit(tx, {
      institutionId: a.institutionId as string,
      actorUserId: a.userId,
      action,
      entityType: 'custom_field',
      entityId: id,
      meta: { label },
    });
  }
}
