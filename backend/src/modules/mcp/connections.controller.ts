import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { recordAudit } from '../../platform/audit/audit.js';
import { Auth, type AuthContext, SessionOnly } from '../../platform/authz/access.js';
import { ALL_CAMPUSES, Db } from '../../platform/db/db.js';
import { AppError } from '../../platform/errors/app-error.js';
import { RateLimits } from '../../platform/http/rate-limits.js';
import { MfaService } from '../identity/application/mfa.service.js';
import { verifyPassword } from '../identity/application/password.js';
import { SessionService } from '../identity/application/sessions.service.js';
import { credentials } from '../identity/infrastructure/schema.js';
import { CODE } from './privacy.js';
import { Pseudonyms } from './pseudonyms.js';

const createBody = z.object({
  label: z.string().trim().min(1).max(60),
  password: z.string().min(1).max(256),
  /** A fresh code from the authenticator app, for accounts with two-step verification. */
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/)
    .optional(),
});
const id = z.string().uuid();
const revealQuery = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  codes: z
    .string()
    .max(1300)
    .transform((s) => [...new Set(s.split(/[\s,]+/).filter(Boolean))])
    .pipe(z.array(z.string().regex(CODE)).min(1).max(100)),
});

/**
 * Profile -> Connected AI apps (spec 2026-11-30 §5.2). Everyone signed in, from a browser session
 * (an AI app's own key never reaches these routes: AuthGuard refuses it outside /v1/mcp).
 */
@Controller('ai-connections')
export class ConnectionsController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Db) private readonly db: Db,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(Pseudonyms) private readonly pseudonyms: Pseudonyms,
  ) {}

  /** Key created or removed, in the school's audit log (never the key). */
  private audit(a: AuthContext, action: string, id: string, label?: string) {
    const institutionId = a.institutionId;
    if (!institutionId) return Promise.resolve();
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      (tx) =>
        recordAudit(tx, {
          institutionId,
          actorUserId: a.userId,
          action,
          entityType: 'ai_connection',
          entityId: id,
          ...(label ? { meta: { label } } : {}),
        }),
    );
  }

  @SessionOnly()
  @Get()
  async list(@Auth() a: AuthContext) {
    return (await this.sessions.listConnections(a.userId)).map((c) => ({
      id: c.id,
      label: c.label,
      createdAt: c.createdAt,
      lastSeenAt: c.lastSeenAt,
      expiresAt: c.absoluteExpiresAt,
    }));
  }

  /** The key is in this response only; Edura keeps its hash. Needs the password again. */
  @SessionOnly()
  @Post()
  @HttpCode(201)
  async create(@Auth() a: AuthContext, @Body() raw: unknown, @Req() req: FastifyRequest) {
    if (a.mfaRequired && !a.mfaVerified) throw new AppError('AUTH_MFA_VERIFICATION_REQUIRED');
    const r = this.limits.mcpCreate.check(a.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
    const b = createBody.parse(raw);
    const [cred] = await this.db.global((tx) =>
      tx
        .select({ hash: credentials.passwordHash })
        .from(credentials)
        .where(eq(credentials.userId, a.userId)),
    );
    if (!cred || !(await verifyPassword(cred.hash, b.password)))
      throw new AppError('AUTH_CURRENT_PASSWORD_INCORRECT');
    // Spec §5.2: an account with two-step verification also gives a fresh code, so a password
    // alone (say, at an unlocked computer) cannot make a 90-day key.
    if (await this.mfa.hasFactor(a.userId)) {
      if (!b.code) throw new AppError('AUTH_MFA_CODE_REQUIRED');
      if (!(await this.mfa.verifyLogin(a.userId, { code: b.code })))
        throw new AppError('AUTH_MFA_INVALID_CODE');
    }
    const made = await this.sessions.createConnection({
      userId: a.userId,
      institutionId: a.institutionId,
      membershipId: a.membershipId,
      mfaVerifiedAt: a.mfaVerified ? new Date() : undefined,
      label: b.label,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    await this.audit(a, 'mcp.connection_created', made.id, b.label);
    return { id: made.id, token: made.token };
  }

  /**
   * Who the person codes in an AI app's answer are (MCP privacy, 2026-12-02). Only for the owner of
   * that connection, signed in to Edura in a browser, and only the names: the AI app never sees
   * this. Recorded in the audit log (the count, never the names).
   */
  @SessionOnly()
  @Get(':id/reveal')
  async reveal(@Auth() a: AuthContext, @Param('id') raw: string, @Query() q: unknown) {
    const cid = id.parse(raw);
    const { day, codes } = revealQuery.parse(q);
    if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
    if (!(await this.sessions.listConnections(a.userId)).some((c) => c.id === cid))
      throw new AppError('RESOURCE_NOT_FOUND');
    const found = await this.pseudonyms.resolve(
      { connection: cid, institutionId: a.institutionId, day },
      a.userId,
      codes,
    );
    await this.audit(a, 'mcp.codes_revealed', cid, `${found.size} of ${codes.length}`);
    return codes.map((c) => ({ code: c, name: found.get(c)?.name ?? null }));
  }

  @SessionOnly()
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') raw: string) {
    const cid = id.parse(raw);
    if (!(await this.sessions.revokeConnection(a.userId, cid)))
      throw new AppError('RESOURCE_NOT_FOUND');
    await this.audit(a, 'mcp.connection_removed', cid);
  }
}
