import 'reflect-metadata';
import { PassThrough } from 'node:stream';
import fastifyCookie from '@fastify/cookie';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { CustomDomainService } from './modules/academics/application/custom-domain.service.js';
import type { Env } from './platform/config/env.js';
import { problem } from './platform/errors/app-error.js';
import { originAllowed } from './platform/http/origin.js';
import { ProblemFilter } from './platform/http/problem.js';
import { ipKey } from './platform/http/rate-limit.js';
import { RateLimits } from './platform/http/rate-limits.js';
import { loadRegistrations } from './platform/registrations.js'; // os-s1
import { SecurityService } from './platform/security/security.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SLOW_MS = 1000;
const FRAME_ROUTES = new Set([
  '/v1/staff-attendance/check-in',
  '/v1/staff-attendance/face',
  '/v1/fees/reconciliation/statements', // os-s2: a bank statement CSV (up to 2 MiB)
  '/v1/student-tools/import/students', // up to 2,000 rows with parent details (spec 2026-12-15)
  '/v1/library/import', // up to 2,000 catalogue rows
]);

export async function createApp(env: Env): Promise<NestFastifyApplication> {
  await loadRegistrations(); // os-s1: approval kinds and job handlers of every module
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(env),
    new FastifyAdapter({
      // Named proxy addresses only, never `true` or a hop count: X-Forwarded-For is believed only
      // when the connection really comes from one of them (e.g. the web app on loopback).
      trustProxy: env.TRUSTED_PROXIES.length > 0 ? env.TRUSTED_PROXIES : false,
      bodyLimit: 256 * 1024, // JSON API; file uploads will use a dedicated limited route
      requestTimeout: 30_000,
      connectionTimeout: 30_000,
    }),
    // rawBody: provider callbacks (os-s6, delivery receipts) are signed over the exact bytes received.
    { logger: env.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'], rawBody: true },
  );
  await app.register(fastifyCookie as never);
  app.setGlobalPrefix('v1', { exclude: ['healthz', 'readyz'] });
  app.useGlobalFilters(new ProblemFilter());

  const fastify = app.getHttpAdapter().getInstance();
  // File uploads send raw bytes; this is the only parser allowed past the 256 KiB JSON limit.
  // 20 MiB fits a teacher's course file (Play & Learn); the files module keeps its own 8 MiB cap.
  fastify.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  // Face enrolment and check-in send three JPEG frames as base64 JSON (about 300 KiB).
  fastify.addHook('onRoute', (route) => {
    if (FRAME_ROUTES.has(route.url)) route.bodyLimit = 2 * 1024 * 1024;
  });
  // os-s2: a provider's notification is signed over the exact bytes it sent, so keep them. Only the
  // payment webhook route is tapped; every other route parses JSON exactly as before.
  fastify.addHook('preParsing', (req, _reply, payload, done) => {
    if (!req.url.startsWith('/v1/payments/webhooks/')) return done(null, payload);
    const chunks: Buffer[] = [];
    const tap = new PassThrough();
    payload.on('data', (c: Buffer) => chunks.push(c));
    payload.on('end', () => {
      (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.concat(chunks);
    });
    payload.on('error', (e) => tap.destroy(e));
    payload.pipe(tap);
    done(null, tap);
  });
  const limits = app.get(RateLimits);
  const security = app.get(SecurityService);
  const domains = app.get(CustomDomainService);
  // The gate (security spec, Layer 1): a banned address is refused before any work. Requests that
  // carry a session cookie are never gated: whether the cookie is valid is the auth guard's job, so a
  // forged one buys nothing and a real user on a banned school network keeps working. Health probes too.
  fastify.addHook('onRequest', async (req, reply) => {
    if (req.url === '/healthz' || req.url === '/readyz') return;
    if (req.cookies?.[env.SESSION_COOKIE_NAME]) return;
    const wait = security.banRemainingS(req.ip);
    if (wait > 0) {
      return reply
        .status(429)
        .header('retry-after', String(wait))
        .header('content-type', 'application/problem+json')
        .send(problem('RATE_LIMITED', undefined, req.id));
    }
  });
  // Broad per-IP ceiling on every request, before any authentication work. Health probes are
  // exempt so monitoring cannot lock itself out; user/tenant ceilings apply after authentication.
  fastify.addHook('onRequest', async (req, reply) => {
    if (req.url === '/healthz' || req.url === '/readyz') return;
    const r = limits.ip.check(ipKey(req.ip));
    if (!r.allowed) {
      return reply
        .status(429)
        .header('retry-after', String(r.retryAfterS))
        .header('content-type', 'application/problem+json')
        .send(problem('RATE_LIMITED', undefined, req.id));
    }
  });
  // Own-origin only. Browsers always send Origin on cross-site state-changing requests;
  // a present-but-unlisted Origin is rejected before any handler runs (CSRF + login-CSRF).
  fastify.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (
      !SAFE_METHODS.has(req.method) &&
      origin &&
      !originAllowed(origin, env.WEB_ORIGINS, env.SITE_DOMAIN) &&
      // an organization's own domain, only once its owner has proved control of it
      !(await domains.originVerified(origin))
    ) {
      security.ipEvent(req.ip, 'origin');
      return reply
        .status(403)
        .header('content-type', 'application/problem+json')
        .send(problem('ORIGIN_NOT_ALLOWED', undefined, req.id));
    }
  });
  // (Runs after the per-IP ceiling above on purpose: checking an own-domain origin costs a database
  // lookup, which an unauthenticated flood of made-up origins must not get for free.)
  // This is a JSON API: nothing it returns should be framed, sniffed, cached or rendered.
  fastify.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    // A route may opt into public caching (the school logo, /v1/branding); everything else no-store.
    if (!String(reply.getHeader('cache-control') ?? '').startsWith('public,')) {
      reply.header('cache-control', 'no-store');
    }
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-origin');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (env.NODE_ENV === 'production') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
  });
  // Slow-request log: names the routes worth caching or indexing. Route pattern only (never the
  // real URL, which can carry ids or search text).
  const http = new Logger('http');
  fastify.addHook('onResponse', async (req, reply) => {
    if (reply.elapsedTime >= SLOW_MS) {
      http.warn(
        `slow ${req.method} ${req.routeOptions.url ?? '?'} ${reply.statusCode} ${Math.round(reply.elapsedTime)}ms`,
      );
    }
  });
  // What every response tells us about the caller (429s, stale cookies, scans): scoring only.
  fastify.addHook('onResponse', async (req, reply) => {
    if (req.url === '/healthz' || req.url === '/readyz') return;
    security.observe(req.ip, {
      status: reply.statusCode,
      hasSession: Boolean(req.cookies?.[env.SESSION_COOKIE_NAME]),
      path: req.url.split('?')[0] ?? '',
    });
  });
  app.enableShutdownHooks();
  return app;
}

export async function closeApp(app: NestFastifyApplication): Promise<void> {
  await app.close(); // also closes DB pools (Db.onModuleDestroy)
}
