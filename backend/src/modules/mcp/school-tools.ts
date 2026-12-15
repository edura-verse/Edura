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
import { CODE, type CodeScope, codesIn, POLICIES, protect, render, utcDay } from './privacy.js';
import { Pseudonyms } from './pseudonyms.js';
import { RouteMap } from './route-map.js';
import type { McpTool, ToolResult, ToolSet } from './rpc.js';

const text = (t: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError } : {}),
});
const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };
const SCHOOL_ARG = {
  school: {
    type: 'string',
    description:
      'Institute code, only for people in several institutes (see list_my_schools). Leave out for your own institute.',
  },
};

const BUILT_INS: McpTool[] = [
  {
    name: 'whoami',
    description:
      'Who you are in Edura: roles, institute, campus or organization level, plan, and which features the plan includes or lacks. Call this first.',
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

export const BUILT_IN_NAMES = BUILT_INS.map((b) => b.name);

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

const FEATURE_NAMES: Record<string, string> = {
  finance: 'Finance',
  report_cards: 'Report cards',
  staff_attendance: 'Staff attendance',
  custom_roles: 'Custom roles',
  library: 'Library',
  incidents: 'Incidents',
  requisitions: 'Requisitions',
  learning: 'Learning',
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
      return 'Not available for your role. If you need it, ask your administrator.';
    case 'PLAN_FEATURE_NOT_INCLUDED': {
      const f = (detail as { feature?: string } | undefined)?.feature ?? '';
      const plan = firstPlanWith.get(f);
      return `${FEATURE_NAMES[f] ?? 'This feature'} is not on your organization's plan${plan ? `; it comes with the ${plan} plan` : ''}. Ask your administrator to upgrade the plan.`;
    }
    case 'AUTH_MFA_VERIFICATION_REQUIRED':
      return 'Your role needs two-step verification. Turn it on in Edura, then connect this AI app again.';
    case 'RATE_LIMITED':
      return `Too many questions at once. Try again in ${retryAfter ?? 'a few'} seconds.`;
    case 'RESOURCE_NOT_FOUND':
      return 'Not found. It may have been removed, or the id is wrong.';
    case 'VALIDATION_FAILED':
      // Ids are masked: one may be a person's real id that Edura resolved from a code.
      return `Edura did not accept those details: ${JSON.stringify(detail ?? '').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '(id)')}`;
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
    @Inject(Pseudonyms) private readonly pseudonyms: Pseudonyms,
  ) {}

  /**
   * `web`: Rahbar (assistant/agent.ts) reads with the person's own browser session instead of an AI
   * app key. Same tools, same privacy codes; no gate header (a browser session never carries one).
   */
  forRequest(token: string, auth: AuthContext, ip: string, web = false): ToolSet {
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
        const r = await this.dispatch(name, args, token, auth, ip, web);
        if (r) await this.audit(auth, name, args.school as string | undefined, !r.isError, web);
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
    web: boolean,
  ): Promise<ToolResult | null> {
    const t = ROUTE_TOOLS.find((x) => x.name === name);
    if (!t && !BUILT_INS.some((b) => b.name === name)) return null;
    // Fail closed: a tool without a privacy policy answers nothing.
    if (!POLICIES[name]) return text('Edura could not answer that.', true);
    const school = typeof args.school === 'string' ? args.school : undefined;
    const institutionId = school
      ? (await this.tenancy.listActiveMemberships(auth.userId)).find((m) => m.slug === school)
          ?.institutionId
      : auth.institutionId;
    if (school && !institutionId)
      return text('You are not a member of that institute, or it is not active.', true);
    const scope: CodeScope = {
      connection: auth.sessionId,
      institutionId: institutionId ?? '',
      day: utcDay(),
    };
    switch (name) {
      case 'whoami': {
        // /auth/me already answers as the right membership (also for another "school").
        const r = await this.replay('/auth/me', {}, args, token, ip, web);
        return 'error' in r
          ? r.error
          : this.answer(name, await this.whoami(r.data as Me, web), scope);
      }
      case 'list_my_schools':
        return this.answer(
          name,
          (await this.tenancy.listActiveMemberships(auth.userId)).map((m) => ({
            code: m.slug,
            name: m.name,
            current: m.institutionId === auth.institutionId,
          })),
          scope,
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
        return this.answer(name, hits, scope);
      }
      case 'read_guide': {
        const m = MANUAL.find((x) => x.id === args.id);
        if (!m || !manualAllowed(m, ctxOf(auth))) return text('No such guide entry for you.', true);
        return this.answer(name, `${m.title}\n${m.lines.join('\n')}`, scope);
      }
    }
    if (!t) return null;
    // A person code from an earlier answer stands for that person's id; Edura turns it back here.
    const given: Record<string, string> = {};
    for (const k of [...Object.keys(t.params ?? {}), ...Object.keys(t.query ?? {})]) {
      const v = args[k];
      if (typeof v !== 'string' || !v) continue;
      if (!CODE.test(v)) {
        given[k] = v;
        continue;
      }
      const who = (await this.pseudonyms.resolve(scope, auth.userId, [v])).get(v);
      if (!who)
        return text(
          `Unknown person code "${v}". Codes change every day: use one from today's answers.`,
          true,
        );
      given[k] = who.userId;
    }
    let path = t.path;
    for (const k of Object.keys(t.params ?? {})) {
      const v = given[k];
      if (typeof v !== 'string' || !PARAM.test(v)) return text(`Missing or invalid "${k}".`, true);
      path = path.replace(`:${k}`, encodeURIComponent(v));
    }
    const query: Record<string, string> = {};
    for (const k of Object.keys(t.query ?? {})) {
      const v = given[k];
      if (v) query[k] = v.slice(0, 200);
    }
    for (const k of t.required ?? []) if (!query[k]) return text(`Missing "${k}".`, true);
    const r = await this.replay(path, query, args, token, ip, web);
    if ('error' in r) return r.error;
    // The filters as the AI app gave them (codes, not ids), so it can state what was asked.
    const filters: Record<string, unknown> = {};
    for (const k of [...Object.keys(t.params ?? {}), ...Object.keys(t.query ?? {})])
      if (typeof args[k] === 'string' && args[k]) filters[k] = args[k];
    if (school) filters.school = school;
    return this.answer(name, r.data, scope, filters, t.screen, web);
  }

  /**
   * The only way data leaves for the AI app: the tool's privacy policy is applied first, then the
   * answer is sized, then the Edura links are added (the screen, and where to see who codes are).
   */
  private answer(
    name: string,
    data: unknown,
    scope: CodeScope,
    filters?: Record<string, unknown>,
    screen?: string,
    web = false,
  ): ToolResult {
    const p = protect(POLICIES[name], data, this.pseudonyms.coder(scope), filters);
    const body = render(p);
    const origin = this.env.WEB_ORIGINS[0];
    if (!origin) return text(body);
    const links: string[] = [];
    if (screen) links.push(`Open in Edura: ${origin}${screen}`);
    const codes = codesIn(JSON.stringify(p.data));
    // Rahbar puts the names back itself, so it gets no reveal link.
    if (codes.length && !web)
      links.push(
        `The person can see who these codes are in Edura (signed in): ${origin}/account/ai-apps/reveal?c=${scope.connection}&d=${scope.day}${codes.length <= 50 ? `&codes=${codes.join(',')}` : ''}`,
      );
    return text(links.length ? `${body}\n${links.join('\n')}` : body);
  }

  /**
   * Runs one GET route in-process as this connection. AuthGuard, permissions, plan features,
   * tenant + RLS and rate limits all apply exactly as for the person's own screens. Returns parsed
   * data only: turning it into text is answer()'s job, after the privacy policy.
   */
  private async replay(
    path: string,
    query: Record<string, string>,
    args: Record<string, unknown>,
    token: string,
    ip: string,
    web = false,
  ): Promise<{ data: unknown } | { error: ToolResult }> {
    const school = typeof args.school === 'string' ? args.school.slice(0, 64) : '';
    const q = new URLSearchParams(query);
    const fastify = this.host.httpAdapter.getInstance<FastifyInstance>();
    const res = await fastify.inject({
      method: 'GET',
      url: `/v1${path}${q.size ? `?${q}` : ''}`,
      remoteAddress: ip,
      headers: {
        cookie: `${this.env.SESSION_COOKIE_NAME}=${token}`,
        ...(web ? {} : { [McpGate.HEADER]: this.gate.secret }),
        ...(school && !web ? { [McpGate.SCHOOL]: school } : {}),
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
        return {
          error: text('You are not a member of that institute, or it is not active.', true),
        };
      const p = (body ?? {}) as { code?: string; detail?: unknown };
      const retry = res.headers['retry-after'];
      return {
        error: text(
          friendly(
            p.code ?? '',
            p.detail,
            await this.firstPlanWith(),
            typeof retry === 'string' ? retry : undefined,
          ),
          true,
        ),
      };
    }
    return { data: body };
  }

  /** Plan that first adds each feature (plans in price order), for upgrade answers. */
  private async firstPlanWith(): Promise<Map<string, string>> {
    const m = new Map<string, string>();
    for (const p of await this.billing.plans())
      for (const f of p.features) if (!m.has(f)) m.set(f, p.name);
    return m;
  }

  private async whoami(me: Me, web = false) {
    const first = await this.firstPlanWith();
    const has = new Set(me.plan?.features ?? []);
    const name = (f: string) => FEATURE_NAMES[f] ?? f;
    return {
      roles: me.roles,
      school: { code: me.institutionSlug, name: me.institutionName },
      level: me.orgLevel ? 'whole organization' : (me.campus?.name ?? null),
      plan: me.plan?.name ?? null,
      featuresIncluded: [...has].map(name),
      featuresNotIncluded: [...first.keys()]
        .filter((f) => !has.has(f))
        .map((f) => ({ feature: name(f), comesWith: first.get(f) })),
      ...(web
        ? {}
        : {
            note: 'Edura answers only with what your own Edura screens show you. Nothing can be changed from here.',
          }),
    };
  }

  /**
   * One audit row per tool call (tool, outcome; never the data or the question), in the log of the
   * institute that was read: with "school" that is the other institute, not the key's default one.
   */
  private async audit(
    a: AuthContext,
    tool: string,
    school: string | undefined,
    ok: boolean,
    web = false,
  ) {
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
          action: web ? 'assistant.tool_called' : 'mcp.tool_called',
          entityType: web ? 'session' : 'ai_connection',
          entityId: a.sessionId,
          meta: { tool, ok },
        }),
      )
      .catch(() => undefined); // never fail an answer because the log write failed
  }
}
