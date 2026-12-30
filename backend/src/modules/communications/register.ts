// Job handlers of the communications hub (loaded by platform/registrations.ts in the API and the worker).
import { registerJobHandler } from '../../platform/jobs/registry.js';
import { dispatchTenant } from './application/dispatcher.js';
import { commsRuntime } from './application/runtime.js';

/**
 * Sends what is queued for one institute, retries with backoff, and wakes itself again for whatever
 * is still waiting. The hourly run is only a safety net; a new notice or a retry enqueues its own
 * run (see wakeDispatcher).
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
