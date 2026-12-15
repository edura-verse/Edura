import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/access.js';
import { RateLimits } from '../../platform/http/rate-limits.js';
import { SecurityService } from '../../platform/security/security.service.js';
import { MCP_TOKEN_PREFIX, SessionService } from '../identity/application/sessions.service.js';
import { handleRpc } from './rpc.js';
import { SchoolTools } from './school-tools.js';

const SERVER = { name: 'edura', version: '1' };

/**
 * Edura MCP endpoint (spec 2026-11-30). The web app serves it at /api/mcp. Declared @Public because
 * it checks the Bearer key itself; every data tool is then checked again by AuthGuard on the route
 * it replays, so nothing here decides who sees what.
 */
@Controller('mcp')
export class McpController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SchoolTools) private readonly tools: SchoolTools,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  /** Stateless server: no server-to-client stream. */
  @Public()
  @Get()
  stream(@Res() reply: FastifyReply) {
    return reply.status(405).header('allow', 'POST').send();
  }

  @Public()
  @Post()
  async rpc(@Req() req: FastifyRequest, @Body() body: unknown, @Res() reply: FastifyReply) {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    // A decoy key (handed to a scanner by a honeypot) burns whoever uses it, then fails like any bad key.
    const decoy = Boolean(token) && this.security.checkCanary(req.ip, token);
    const auth =
      !decoy && token.startsWith(MCP_TOKEN_PREFIX)
        ? await this.sessions.resolve(token, { mcp: true })
        : null;
    if (!auth) {
      await this.security.delayFailure(req.ip);
      return reply.status(401).header('www-authenticate', 'Bearer realm="edura"').send({
        code: 'AUTH_UNAUTHENTICATED',
        title: 'Connect this AI app again with a new key from Edura (Account, Connected AI apps)',
      });
    }
    const limit = this.limits.mcp.check(auth.sessionId);
    if (!limit.allowed)
      return reply
        .status(429)
        .header('retry-after', String(limit.retryAfterS))
        .send({ code: 'RATE_LIMITED' });
    const r = await handleRpc(body, this.tools.forRequest(token, auth, req.ip), SERVER);
    return r.body === undefined
      ? reply.status(r.status).send()
      : reply.status(r.status).send(r.body);
  }
}
