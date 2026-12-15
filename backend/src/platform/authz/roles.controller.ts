import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { RequireFeature } from '../../modules/billing/http/require-feature.js';
import { RESERVED_ROLE_KEYS } from '../../modules/tenancy/application/tenancy.service.js';
import { recordAudit } from '../audit/audit.js';
import { Db } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import { Auth, type AuthContext, RequirePermission, StepUp } from './access.js';
import { actorOf, tenantCtx } from './actor.js';
import { isPermission, PERMISSIONS } from './permissions.js';
import { rolePermissions, roles } from './schema.js';

const createRole = z.object({
  // Optional: derived from the name when omitted (the UI only asks for a name).
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .refine((k) => !RESERVED_ROLE_KEYS.includes(k), 'that key belongs to a built-in role')
    .optional(),
  name: z.string().min(1).max(80),
  permissions: z.array(z.string()).max(PERMISSIONS.length),
});

@Controller('roles')
export class RolesController {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** The permission catalog, for building a role in the UI. */
  @RequirePermission('roles:read')
  @Get('permissions')
  permissions() {
    return PERMISSIONS;
  }

  @RequirePermission('roles:read')
  @Get()
  async list(@Auth() auth: AuthContext) {
    return this.db.withTenant(this.ctx(auth), async (tx) => {
      const rs = await tx.select().from(roles);
      const ps = rs.length
        ? await tx
            .select()
            .from(rolePermissions)
            .where(
              inArray(
                rolePermissions.roleId,
                rs.map((r) => r.id),
              ),
            )
        : [];
      return rs.map((r) => ({
        id: r.id,
        key: r.key,
        name: r.name,
        isSystem: r.isSystem,
        permissions: ps
          .filter((p) => p.roleId === r.id)
          .map((p) => p.permissionKey)
          .sort(),
      }));
    });
  }

  @RequirePermission('roles:manage')
  @RequireFeature('custom_roles')
  @StepUp()
  @Post()
  async create(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const body = createRole.parse(raw);
    const wanted = [...new Set(body.permissions)];
    if (!wanted.every(isPermission)) throw new AppError('ROLE_UNKNOWN_PERMISSION');
    // Cannot grant a permission you do not hold.
    if (!wanted.every((p) => auth.permissions.has(p)))
      throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
    const institutionId = auth.institutionId as string;
    const key =
      body.key ??
      `${
        body.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .replace(/^[^a-z]+/, '')
          .slice(0, 30) || 'role'
      }_${randomBytes(3).toString('hex')}`;
    return this.db.withTenant(this.ctx(auth), async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({ institutionId, key, name: body.name })
        .returning();
      if (!role) throw new Error('role insert failed');
      if (wanted.length) {
        await tx
          .insert(rolePermissions)
          .values(
            wanted.map((permissionKey) => ({ institutionId, roleId: role.id, permissionKey })),
          );
      }
      await recordAudit(tx, {
        institutionId,
        actorUserId: auth.userId,
        action: 'role.created',
        entityType: 'role',
        entityId: role.id,
        meta: { permissions: wanted },
      });
      return { id: role.id, key: role.key, name: role.name, permissions: wanted.sort() };
    });
  }

  private ctx(auth: AuthContext) {
    return tenantCtx(actorOf(auth));
  }
}
