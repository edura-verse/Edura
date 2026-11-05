import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit } from '../audit/audit.js';
import { Db } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import { Auth, type AuthContext, RequirePermission } from './access.js';
import { isPermission, PERMISSIONS } from './permissions.js';
import { rolePermissions, roles } from './schema.js';

const createRole = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  name: z.string().min(1).max(80),
  permissions: z.array(z.string()).max(PERMISSIONS.length),
});

@Controller('roles')
export class RolesController {
  constructor(@Inject(Db) private readonly db: Db) {}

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
  @Post()
  async create(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const body = createRole.parse(raw);
    const wanted = [...new Set(body.permissions)];
    if (!wanted.every(isPermission)) throw new AppError('ROLE_UNKNOWN_PERMISSION');
    // Cannot grant a permission you do not hold.
    if (!wanted.every((p) => auth.permissions.has(p)))
      throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
    const institutionId = auth.institutionId as string;
    return this.db.withTenant(this.ctx(auth), async (tx) => {
      const [role] = await tx
        .insert(roles)
        .values({ institutionId, key: body.key, name: body.name })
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
    return { tenantId: auth.institutionId as string, actorUserId: auth.userId };
  }
}
