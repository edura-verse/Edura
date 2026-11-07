import { sql } from 'drizzle-orm';
import { foreignKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import {
  campuses,
  institutions,
  memberships,
} from '../../modules/tenancy/infrastructure/schema.js';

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

/** The session's active campus (empty at organization level => NULL). Spec §3.3. */
const activeCampus = sql`nullif(current_setting('app.campus_id', true), '')::uuid`;

/** Campus-owned row: always belongs to one campus, stamped from the session. */
export const campusCol = () => uuid('campus_id').notNull().default(activeCampus);
/** Org default (NULL, shared by every campus) or a campus override (set). */
export const campusDefaultCol = () => uuid('campus_id').default(activeCampus);

/** Composite FK: the campus belongs to the SAME institution as the row. */
export const campusFk = (t: { institutionId: unknown; campusId: unknown }) =>
  foreignKey({
    columns: [t.institutionId as never, t.campusId as never],
    foreignColumns: [campuses.institutionId, campuses.id],
  });
