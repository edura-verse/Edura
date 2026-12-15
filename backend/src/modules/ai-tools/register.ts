import { z } from 'zod';
import { AiService } from '../../platform/ai/ai.service.js';
import { loadEnv } from '../../platform/config/env.js';
import { ALL_CAMPUSES } from '../../platform/db/db.js';
import { PermanentJobError, registerJobHandler } from '../../platform/jobs/registry.js';
import { activeGenerationService, GenerationService } from './application/generation.service.js';
import { AiSettingsService } from './application/settings.service.js';

// os-s9: the long AI generations (lesson plans, worksheets, exam questions) run as a platform job.
// One attempt only: the run marks its own failure on the generation, and a second automatic try
// would count against the monthly quota twice. "Try again" on the page makes a new job.
registerJobHandler(
  'ai.generate',
  async (ctx) => {
    if (!ctx.job.actorUserId) throw new PermanentJobError('a generation always has a person');
    // The API process already has its service; the worker process (no Nest) makes one.
    let svc = activeGenerationService();
    if (!svc) {
      const env = loadEnv();
      const ai = new AiService(env, ctx.db);
      svc = new GenerationService(ctx.db, ai, new AiSettingsService(ctx.db, env, ai), env);
    }
    await svc.execute(
      { institutionId: ctx.job.institutionId, userId: ctx.job.actorUserId, campus: ALL_CAMPUSES },
      ctx.job.payload.generationId,
    );
  },
  {
    title: 'AI generation',
    payload: z.object({ generationId: z.uuid() }),
    maxAttempts: 1,
  },
);
