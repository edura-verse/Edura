// Job handlers of attendance (loaded by platform/registrations.ts in the API and the worker).
import { sql } from 'drizzle-orm';
import { registerJobHandler } from '../../platform/jobs/registry.js';

/**
 * Phone use by students is no longer recorded (the phone alerts were removed). What was recorded
 * before still goes after 90 days, as it was promised to; the table ends up empty.
 */
registerJobHandler(
  'attendance.phone_sightings_purge',
  async (ctx) => {
    await ctx.run((tx) =>
      tx.execute(sql`delete from phone_sightings where on_date < current_date - 90`),
    );
  },
  { title: 'Delete old phone sightings', schedule: 'daily' },
);
