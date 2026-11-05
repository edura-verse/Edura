import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import type { Env } from './platform/config/env.js';
import { ProblemFilter } from './platform/http/problem.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function createApp(env: Env): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(env),
    new FastifyAdapter({ trustProxy: env.NODE_ENV === 'production' }),
    { logger: env.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'] },
  );
  await app.register(fastifyCookie as never);
  app.setGlobalPrefix('v1', { exclude: ['healthz', 'readyz'] });
  app.useGlobalFilters(new ProblemFilter());

  const fastify = app.getHttpAdapter().getInstance();
  // Own-origin only. Browsers always send Origin on cross-site state-changing requests;
  // a present-but-unlisted Origin is rejected before any handler runs (CSRF + login-CSRF).
  fastify.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (!SAFE_METHODS.has(req.method) && origin && !env.WEB_ORIGINS.includes(origin)) {
      return reply
        .status(403)
        .header('content-type', 'application/problem+json')
        .send({ type: 'about:blank', status: 403, code: 'bad_origin' });
    }
  });
  fastify.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'no-store');
  });
  app.enableShutdownHooks();
  return app;
}

export async function closeApp(app: NestFastifyApplication): Promise<void> {
  await app.close(); // also closes DB pools (Db.onModuleDestroy)
}
