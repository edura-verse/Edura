// Job handlers of the communications hub (loaded by platform/registrations.ts in the API and the worker).
import { registerJobHandler } from '../../platform/jobs/registry.js';
import { runDailyAutomations } from './application/automations.js';
import { dispatchTenant } from './application/dispatcher.js';
import { commsRuntime } from './application/runtime.js';

/**
 * Sends what is queued for one institute: starts scheduled campaigns that are due, sends queued
 * deliveries, retries with backoff, and wakes itself again for whatever is still waiting. The hourly
 * run is only a safety net; a new message or a retry enqueues its own run (see wakeDispatcher).
 */
registerJobHandler(
  'comms.dispatch',
  async (ctx) => {
    const rt = commsRuntime();
    await dispatchTenant(
      {
        db: ctx.db,
        box: rt.box,
        secrets: rt.secrets,
        env: { nodeEnv: rt.nodeEnv, fetch: rt.fetch },
      },
      ctx.job.institutionId,
      { signal: ctx.signal },
    );
  },
  { title: 'Send queued messages', schedule: 'hourly' },
);

/**
 * The daily fee-reminder rules (N days before / after the due date). Runs once a day per institute;
 * if the worker picks it up before 08:00 institute time it queues itself for 08:00 instead.
 */
registerJobHandler(
  'comms.automations',
  async (ctx) => {
    await ctx.run((tx) => runDailyAutomations(tx, ctx.job.institutionId));
  },
  { title: 'Daily fee reminders', schedule: 'daily' },
);
