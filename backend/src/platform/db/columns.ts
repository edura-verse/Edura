import { sql } from 'drizzle-orm';
import { foreignKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { institutions, memberships } from '../../modules/tenancy/infrastructure/schema.js';

/** Column shorthands shared by every tenant table (keeps schemas short and uniform). */
export const tenantCol = () =>
  uuid('institution_id')
    .notNull()
    .references(() => institutions.id);
export const idCol = () => uuid('id').notNull().default(sql`uuidv7()`);
export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** Composite FK pinning a row to the SAME institution as the row it references. */
export const tenantFk = (
  t: { institutionId: unknown },
  col: unknown,
  target: { institutionId: unknown; id: unknown },
) =>
  foreignKey({
    columns: [t.institutionId as never, col as never],
    foreignColumns: [target.institutionId as never, target.id as never],
  });

/** Composite FK to a person (membership) of the same institution. */
export const memberFk = (t: { institutionId: unknown }, col: unknown) =>
  foreignKey({
    columns: [t.institutionId as never, col as never],
    foreignColumns: [memberships.institutionId, memberships.userId],
  });
