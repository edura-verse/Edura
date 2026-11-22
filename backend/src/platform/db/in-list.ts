import { sql } from 'drizzle-orm';

/** Ids as a comma-separated SQL list for `in (...)`. An empty list becomes `null`, which matches nothing. */
export const inList = (ids: readonly string[]) =>
  ids.length
    ? sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )
    : sql`null`;
