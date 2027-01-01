import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_KEY, type Access } from '../src/platform/authz/access.js';
import { harness } from './harness.js';

/**
 * Cross-stage guard: every route that needs no sign-in is listed here on purpose. A new `@Public()`
 * route (a stage added one by mistake, or a refactor dropped `@RequirePermission`) fails this test
 * until someone reads it and adds it below with the reason.
 */
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 180_000);
afterAll(async () => {
  await h?.close();
});

const METHOD = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'];

interface Route {
  method: string;
  path: string;
  access: Access | undefined;
}

function routes(): Route[] {
  const out: Route[] = [];
  for (const mod of h.app.get(ModulesContainer).values()) {
    for (const ctrl of mod.controllers.values()) {
      const type = ctrl.metatype as (new (...a: never[]) => unknown) | null;
      if (!type) continue;
      const base = (Reflect.getMetadata('path', type) as string | string[] | undefined) ?? '';
      const classAccess = Reflect.getMetadata(ACCESS_KEY, type) as Access | undefined;
      for (const name of Object.getOwnPropertyNames(type.prototype)) {
        const fn = (type.prototype as Record<string, unknown>)[name];
        if (typeof fn !== 'function') continue;
        const verb = Reflect.getMetadata('method', fn) as number | undefined;
        if (verb === undefined) continue;
        const sub = (Reflect.getMetadata('path', fn) as string | string[] | undefined) ?? '';
        const join = (a: string | string[], b: string | string[]) =>
          `/${[a, b].flat().join('/').split('/').filter(Boolean).join('/')}`;
        out.push({
          method: METHOD[verb as RequestMethod] ?? String(verb),
          path: join(base, sub),
          access: (Reflect.getMetadata(ACCESS_KEY, fn) as Access | undefined) ?? classAccess,
        });
      }
    }
  }
  return out;
}

// Why each is open:
//  - sign-in, sign-up, plans, branding, health: before there is a session.
//  - /public/*: the public API; each handler checks an API key itself.
//  - /mcp: the AI-app endpoint; it checks its own bearer key.
//  - /host-lookup/:domain (own domains, 2026-12-24): the web server asks, before any sign-in, which
//    organization verified a domain. It answers an organization code and nothing else, and only for
//    domains whose owner proved control with a DNS record (rate limited like every public route).
//  - /enquire/:code (os-s5): the public admission form (rate limited, honeypot, never makes an account).
//  - /webhooks/comms/... (os-s6) and /payments/webhooks/... (os-s2): provider callbacks whose
//    signature is checked over the raw body before anything is read.
//  - /admin/backup, /admin/users-export, /debug/env, /legacy/login, /oauth/token: decoys (security
//    spec, Layer 1). They return a fake key and ban whoever calls them; no real data behind them.
const OPEN_ON_PURPOSE = new Set<string>([
  'GET /admin/backup',
  'GET /admin/users-export',
  'GET /debug/env',
  'POST /legacy/login',
  'POST /oauth/token',
  'GET /billing/plans',
  'GET /branding/:code',
  'GET /branding/:code/logo',
  'GET /enquire/:code',
  'GET /healthz',
  'GET /host-lookup/:domain',
  'GET /mcp',
  'GET /public/attendance',
  'GET /public/classes',
  'GET /public/exam-results',
  'GET /public/exams',
  'GET /public/fee-vouchers',
  'GET /public/payments',
  'GET /public/staff',
  'GET /public/students',
  'GET /readyz',
  'GET /webhooks/comms/:channel/:institutionId',
  'POST /auth/handoff/redeem',
  'POST /auth/login',
  'POST /enquire/:code',
  'POST /mcp',
  'POST /payments/webhooks/:provider/:institutionId',
  'POST /signup',
  'POST /signup/email-code', // owner 2026-12-16: the owner's email is confirmed first
  'POST /signup/email-code/verify',
  'POST /signup/phone-code', // owner 2026-12-26: then the owner's number, on WhatsApp
  'POST /signup/phone-code/verify',
  'POST /webhooks/comms/:channel/:institutionId',
]);

describe('routes without a sign-in', () => {
  it('every route declares its access (deny by default is not the only line of defence)', () => {
    const undeclared = routes().filter((r) => !r.access);
    expect(undeclared.map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });

  it('lists the public routes', () => {
    const open = routes()
      .filter((r) => r.access?.kind === 'public')
      .map((r) => `${r.method} ${r.path}`)
      .sort();
    expect(open).toEqual([...OPEN_ON_PURPOSE].sort());
  });
});
