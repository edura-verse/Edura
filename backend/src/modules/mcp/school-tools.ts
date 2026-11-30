import { Inject, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { recordAudit } from '../../platform/audit/audit.js';
import type { AuthContext } from '../../platform/authz/access.js';
import { PERMISSIONS } from '../../platform/authz/permissions.js';
import type { Env } from '../../platform/config/env.js';
import { ENV } from '../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../platform/db/db.js';
import { MANUAL } from '../assistant/content/manual.js';
import { type Ctx, manualAllowed } from '../assistant/engine.js';
import { BillingService } from '../billing/application/billing.service.js';
import { TenancyService } from '../tenancy/application/tenancy.service.js';
import { ROUTE_TOOLS, type RouteTool } from './allowlist.js';
import { McpGate } from './mcp-gate.js';
import { RouteMap } from './route-map.js';
import type { McpTool, ToolResult, ToolSet } from './rpc.js';

const MAX_ROWS = 50;
const MAX_CHARS = 30_000;
const text = (t: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError } : {}),
});
const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };
const SCHOOL_ARG = {
  school: {
    type: 'string',
    description:
      'Institute code, only for people in several institutes (see list_my_schools). Leave out for your own school.',
  },
};

const BUILT_INS: McpTool[] = [
  {
    name: 'whoami',
    description:
      'Who you are in Edura: roles, school, campus or organization level, plan, and which features the plan includes or lacks. Call this first.',
    inputSchema: { ...NO_ARGS, properties: { ...SCHOOL_ARG } },
  },
  {
    name: 'search_guide',
    description:
      'Search the Edura user guide: how to do something, where a screen is. Only the parts that apply to you.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What you want to do, in plain words' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_guide',
    description: 'Read one guide entry found by search_guide.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Entry id from search_guide' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_my_schools',
    description:
      'Institutes you belong to (organization owners have several). Pass a code as "school" to other tools.',
    inputSchema: NO_ARGS,
  },
];

export function inputSchema(t: RouteTool) {
  const props: Record<string, unknown> = { ...SCHOOL_ARG };
  for (const [k, d] of Object.entries(t.params ?? {}))
    props[k] = { type: 'string', description: d };
  for (const [k, d] of Object.entries(t.query ?? {})) props[k] = { type: 'string', description: d };
  return {
    type: 'object',
    properties: props,
    required: [...Object.keys(t.params ?? {}), ...(t.required ?? [])],
    additionalProperties: false,
  };
}

/** Caps what goes to the AI app: at most MAX_ROWS rows of a list and MAX_CHARS characters. */
export function shapeResult(data: unknown): string {
  let note = '';
  let out = data;
  if (Array.isArray(data) && data.length > MAX_ROWS) {
    out = data.slice(0, MAX_ROWS);
    note = `\n(Showing ${MAX_ROWS} of ${data.length}. Ask a narrower question to see others.)`;
  }
  let s = typeof out === 'string' ? out : JSON.stringify(out ?? null);
  if (s.length > MAX_CHARS) {
    s = s.slice(0, MAX_CHARS);
    note = '\n(Cut short: too long. Ask a narrower question.)';
  }
  return s + note;
}

const FEATURE_NAMES: Record<string, string> = {
  finance: 'Finance',
  report_cards: 'Report cards',
  staff_attendance: 'Staff attendance',
  custom_roles: 'Custom roles',
  library: 'Library',
  incidents: 'Incidents',
  requisitions: 'Requisitions',
  learning: 'Learning',
  literacy: 'Literacy',
  games: 'Play & Learn',
  organizations: 'More than one institute',
};

/** Edura's refusal in words an AI app can pass on (spec §7). */
export function friendly(
  code: string,
  detail: unknown,
  firstPlanWith: Map<string, string>,
  retryAfter?: string,
): string {
  switch (code) {
    case 'AUTHZ_PERMISSION_DENIED':
    case 'TENANT_NOT_SELECTED':
    case 'CAMPUS_NOT_SELECTED':
      return 'Not available for your role. If you need it, ask your school administrator.';
    case 'PLAN_FEATURE_NOT_INCLUDED': {
      const f = (detail as { feature?: string } | undefined)?.feature ?? '';
      const plan = firstPlanWith.get(f);
      return `${FEATURE_NAMES[f] ?? 'This feature'} is not on your school's plan${plan ? `; it comes with the ${plan} plan` : ''}. Ask your school administrator to upgrade the plan.`;
    }
    case 'AUTH_MFA_VERIFICATION_REQUIRED':
      return 'Your role needs two-step verification. Turn it on in Edura, then connect this AI app again.';
    case 'RATE_LIMITED':
      return `Too many questions at once. Try again in ${retryAfter ?? 'a few'} seconds.`;
    case 'RESOURCE_NOT_FOUND':
      return 'Not found. It may have been removed, or the id is wrong.';
    case 'VALIDATION_FAILED':
      return `Edura did not accept those details: ${JSON.stringify(detail ?? '')}`;
    default:
      return 'Edura could not answer that.';
  }
}

const ctxOf = (a: AuthContext): Ctx => ({
  family: a.roles.some((r) => r === 'student' || r === 'guardian'),
  perms: a.permissions,
  admin: PERMISSIONS.every((p) => a.permissions.has(p)),
  student: a.roles.includes('student'),
  guardian: a.roles.includes('guardian'),
});
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
const PARAM = /^[A-Za-z0-9_-]{1,64}$/;

/** The parts of GET /auth/me that whoami passes on. */
interface Me {
  displayName: string;
  institutionName: string | null;
  institutionSlug: string | null;
  roles: string[];
  campus: { name: string } | null;
  orgLevel: boolean;
  plan: { name: string; features: string[] } | null;
}

/** The tools one AI app connection sees on the school endpoint (spec §7). */
@Injectable()
export class SchoolTools {
  constructor(
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
    @Inject(McpGate) private readonly gate: McpGate,
    @Inject(RouteMap) private readonly routes: RouteMap,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  forRequest(token: string, auth: AuthContext, ip: string): ToolSet {
    return {
      // A tool whose route needs a permission this person lacks is left out; a tool only the
      // school's plan blocks stays in, so the AI app can pass on the upgrade answer.
      list: async () => [
        ...BUILT_INS,
        ...ROUTE_TOOLS.filter((t) => {
          if (t.roles && !t.roles.some((r) => auth.roles.includes(r))) return false;
          const a = this.routes.access(t.path);
          return a?.kind !== 'permission' || auth.permissions.has(a.permission);
        }).map((t) => ({ name: t.name, description: t.description, inputSchema: inputSchema(t) })),
      ],
      call: async (name, args) => {
        if (
          args.school !== undefined &&
          (typeof args.school !== 'string' || !PARAM.test(args.school))
        )
          return text('Invalid "school": use a code from list_my_schools.', true);
        const r = await this.dispatch(name, args, token, auth, ip);
        if (r) await this.audit(auth, name, args.school as string | undefined, !r.isError);
        return r;
      },
    };
  }

  private async dispatch(
    name: string,
    args: Record<string, unknown>,
    token: string,
    auth: AuthContext,
    ip: string,
  ): Promise<ToolResult | null> {
    switch (name) {
      case 'whoami': {
        // /auth/me already answers as the right membership (also for another "school").
        const r = await this.replay('/auth/me', {}, args, token, ip);
        return r.isError ? r : text(JSON.stringify(await this.whoami(r.data as Me)));
      }
      case 'list_my_schools':
        return text(
          JSON.stringify(
            (await this.tenancy.listActiveMemberships(auth.userId)).map((m) => ({
              code: m.slug,
              name: m.name,
              current: m.institutionId === auth.institutionId,
            })),
          ),
        );
      case 'search_guide': {
        const q = words(String(args.query ?? '')).slice(0, 12);
        const ctx = ctxOf(auth);
        const hits = MANUAL.filter((m) => manualAllowed(m, ctx))
          .map((m) => {
            const hay = `${m.title} ${m.asks.join(' ')}`.toLowerCase();
            return { m, score: q.filter((w) => hay.includes(w)).length };
          })
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 8)
          .map(({ m }) => ({ id: m.id, title: m.title }));
        return text(JSON.stringify(hits));
      }
      case 'read_guide': {
        const m = MANUAL.find((x) => x.id === args.id);
        if (!m || !manualAllowed(m, ctxOf(auth))) return text('No such guide entry for you.', true);
        return text(`${m.title}\n${m.lines.join('\n')}`);
      }
    }
    const t = ROUTE_TOOLS.find((x) => x.name === name);
    if (!t) return null;
    let path = t.path;
    for (const k of Object.keys(t.params ?? {})) {
      const v = args[k];
      if (typeof v !== 'string' || !PARAM.test(v)) return text(`Missing or invalid "${k}".`, true);
      path = path.replace(`:${k}`, encodeURIComponent(v));
    }
    const query: Record<string, string> = {};
    for (const k of Object.keys(t.query ?? {})) {
      const v = args[k];
      if (typeof v === 'string' && v) query[k] = v.slice(0, 200);
    }
    for (const k of t.required ?? []) if (!query[k]) return text(`Missing "${k}".`, true);
    const r = await this.replay(path, query, args, token, ip);
    const origin = this.env.WEB_ORIGINS[0];
    return r.isError || !t.screen || !origin
      ? r
      : text(`${r.content[0]?.text}\nOpen in Edura: ${origin}${t.screen}`);
  }

  /**
   * Runs one GET route in-process as this connection. AuthGuard, permissions, plan features,
   * tenant + RLS and rate limits all apply exactly as for the person's own screens.
   */
  private async replay(
    path: string,
    query: Record<string, string>,
    args: Record<string, unknown>,
    token: string,
    ip: string,
  ): Promise<ToolResult & { data?: unknown }> {
    const school = typeof args.school === 'string' ? args.school.slice(0, 64) : '';
    const q = new URLSearchParams(query);
    const fastify = this.host.httpAdapter.getInstance<FastifyInstance>();
    const res = await fastify.inject({
      method: 'GET',
      url: `/v1${path}${q.size ? `?${q}` : ''}`,
      remoteAddress: ip,
      headers: {
        cookie: `${this.env.SESSION_COOKIE_NAME}=${token}`,
        [McpGate.HEADER]: this.gate.secret,
        ...(school ? { [McpGate.SCHOOL]: school } : {}),
      },
    });
    let body: unknown;
    try {
      body = res.body ? JSON.parse(res.body) : null;
    } catch {
      body = res.body;
    }
    if (res.statusCode >= 400) {
      if (res.statusCode === 401 && school)
        return text('You are not a member of that institute, or it is not active.', true);
      const p = (body ?? {}) as { code?: string; detail?: unknown };
      const retry = res.headers['retry-after'];
      return text(
        friendly(
          p.code ?? '',
          p.detail,
          await this.firstPlanWith(),
          typeof retry === 'string' ? retry : undefined,
        ),
        true,
      );
    }
    return { ...text(shapeResult(body)), data: body };
  }

  /** Plan that first adds each feature (plans in price order), for upgrade answers. */
  private async firstPlanWith(): Promise<Map<string, string>> {
    const m = new Map<string, string>();
    for (const p of await this.billing.plans())
      for (const f of p.features) if (!m.has(f)) m.set(f, p.name);
    return m;
  }

  private async whoami(me: Me) {
    const first = await this.firstPlanWith();
    const has = new Set(me.plan?.features ?? []);
    const name = (f: string) => FEATURE_NAMES[f] ?? f;
    return {
      name: me.displayName,
      roles: me.roles,
      school: { code: me.institutionSlug, name: me.institutionName },
      level: me.orgLevel ? 'whole organization' : (me.campus?.name ?? null),
      plan: me.plan?.name ?? null,
      featuresIncluded: [...has].map(name),
      featuresNotIncluded: [...first.keys()]
        .filter((f) => !has.has(f))
        .map((f) => ({ feature: name(f), comesWith: first.get(f) })),
      note: 'Edura answers only with what your own Edura screens show you. Nothing can be changed from here.',
    };
  }

  /**
   * One audit row per tool call (tool, outcome; never the data or the question), in the log of the
   * institute that was read: with "school" that is the other institute, not the key's default one.
   */
  private async audit(a: AuthContext, tool: string, school: string | undefined, ok: boolean) {
    const institutionId = school
      ? (await this.tenancy.listActiveMemberships(a.userId)).find((m) => m.slug === school)
          ?.institutionId
      : a.institutionId;
    if (!institutionId) return;
    await this.db
      .withTenant({ tenantId: institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES }, (tx) =>
        recordAudit(tx, {
          institutionId,
          actorUserId: a.userId,
          action: 'mcp.tool_called',
          entityType: 'ai_connection',
          entityId: a.sessionId,
          meta: { tool, ok },
        }),
      )
      .catch(() => undefined); // never fail an answer because the log write failed
  }
}
