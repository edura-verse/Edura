import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../platform/authz/access.js';
import type { Env } from '../../platform/config/env.js';
import { ENV } from '../../platform/config/tokens.js';
import { AppError } from '../../platform/errors/app-error.js';
import { RateLimits } from '../../platform/http/rate-limits.js';
import { RahbarAgent } from './agent.js';
import { AssistantService } from './assistant.service.js';

const ask = z.object({
  text: z.string().trim().min(1).max(500),
  /** The person's own earlier questions in this chat (never Rahbar's answers: those carry names). */
  earlier: z.array(z.string().trim().max(500)).max(4).default([]),
});
const act = z.object({
  action: z.string().max(64),
  values: z.record(z.string().max(64), z.string().max(2000)),
});

@Controller('assistant')
export class AssistantController {
  constructor(
    @Inject(AssistantService) private readonly svc: AssistantService,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(RahbarAgent) private readonly agent: RahbarAgent,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private gate(a: AuthContext) {
    if (a.mfaRequired && !a.mfaVerified) throw new AppError('AUTH_MFA_VERIFICATION_REQUIRED');
    const r = this.limits.assistant.check(a.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
  }
  private token(req: FastifyRequest): string {
    return req.cookies?.[this.env.SESSION_COOKIE_NAME] ?? '';
  }

  /**
   * Any signed-in person may ask; what they get back is decided per role inside the service, from
   * the verified session only. It answers with the same data as the staff screens, so it needs the
   * same MFA check that permission routes get (`@SessionOnly` alone does not apply it).
   */
  @SessionOnly()
  @Post('ask')
  @HttpCode(200)
  ask(@Auth() a: AuthContext, @Body() raw: unknown, @Req() req: FastifyRequest) {
    this.gate(a);
    const q = ask.parse(raw);
    return this.svc.ask(a, q.text, { token: this.token(req), ip: req.ip, earlier: q.earlier });
  }

  /**
   * Confirm on one of Rahbar's cards: runs that action's own route as this person (agent.ts), so
   * the route's permission, plan, validation and write limits decide, exactly as on its screen.
   */
  @SessionOnly()
  @Post('act')
  @HttpCode(200)
  act(@Auth() a: AuthContext, @Body() raw: unknown, @Req() req: FastifyRequest) {
    this.gate(a);
    const b = act.parse(raw);
    return this.agent.act(a, this.token(req), req.ip, b.action, b.values);
  }
}
