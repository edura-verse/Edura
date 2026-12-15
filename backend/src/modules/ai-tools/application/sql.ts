import { sql } from 'drizzle-orm';

/** A text[] parameter. (drizzle expands a bare JS array into a row list, which is not an array.) */
export const textArray = (xs: readonly string[]) =>
  sql`array[${sql.join(
    xs.map((p) => sql`${p}`),
    sql`, `,
  )}]::text[]`;
