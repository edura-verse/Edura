import { AppError } from '../errors/app-error.js';
import type { AuthContext } from './access.js';

export interface Actor {
  institutionId: string;
  userId: string;
}

/** The verified caller inside a tenant. Never built from client-supplied ids. */
export function actorOf(a: AuthContext): Actor {
  if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
  return { institutionId: a.institutionId, userId: a.userId };
}
