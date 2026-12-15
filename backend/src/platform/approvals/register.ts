import { registerJobHandler } from '../jobs/registry.js';
import { registerDemoKind } from './demo-kind.js';
import { escalateOverdue } from './engine.js';

// Daily: flag requests that waited longer than their policy allows and tell the next holders.
registerJobHandler(
  'approvals.escalate',
  async (ctx) => {
    await ctx.run((tx) => escalateOverdue(tx));
  },
  { title: 'Escalate overdue approvals', schedule: 'daily' },
);

// The demo kind is never available in production.
const demo = process.env.EDURA_DEMO_APPROVALS === 'on';
if (demo && process.env.NODE_ENV === 'production')
  throw new Error(
    'EDURA_DEMO_APPROVALS=on is for development and tests only; it is refused in production',
  );
if (process.env.NODE_ENV === 'test' || demo) registerDemoKind();
