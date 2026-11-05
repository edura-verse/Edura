import type { Tx } from '../db/db.js';
import { auditLog } from './schema.js';

export interface AuditEntry {
  institutionId: string;
  actorUserId?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  requestId?: string;
}

/** Written inside the caller's transaction so the audit row commits or rolls back with the change. */
export async function recordAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values(entry);
}
