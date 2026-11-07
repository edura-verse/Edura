import { ALL_CAMPUSES, type CampusScope, type TenantContext } from '../db/db.js';
import { AppError } from '../errors/app-error.js';
import type { AuthContext } from './access.js';

export interface Actor {
  institutionId: string;
  userId: string;
  campus: CampusScope;
}

/** The verified caller inside a tenant. Never built from client-supplied ids. */
export function actorOf(a: AuthContext): Actor {
  if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
  const campus: CampusScope | null = a.orgLevel
    ? ALL_CAMPUSES
    : a.campusId
      ? { campusId: a.campusId }
      : null;
  if (!campus) throw new AppError('CAMPUS_NOT_SELECTED');
  return { institutionId: a.institutionId, userId: a.userId, campus };
}

/** The tenant transaction context for an actor (the only way services should build one). */
export const tenantCtx = (a: Actor): TenantContext => ({
  tenantId: a.institutionId,
  actorUserId: a.userId,
  campus: a.campus,
});
