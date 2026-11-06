import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../platform/authz/access.js';
import { AppError } from '../../platform/errors/app-error.js';
import { RateLimits } from '../../platform/http/rate-limits.js';
import { AssistantService } from './assistant.service.js';

const ask = z.object({ text: z.string().trim().min(1).max(500) });

@Controller('assistant')
export class AssistantController {
  constructor(
    @Inject(AssistantService) private readonly svc: AssistantService,
    @Inject(RateLimits) private readonly limits: RateLimits,
  ) {}

  /**
   * Any signed-in person may ask; what they get back is decided per role inside the service, from
   * the verified session only. It answers with the same data as the staff screens, so it needs the
   * same MFA check that permission routes get (`@SessionOnly` alone does not apply it).
   */
  @SessionOnly()
  @Post('ask')
  @HttpCode(200)
  ask(@Auth() a: AuthContext, @Body() raw: unknown) {
    if (a.mfaRequired && !a.mfaVerified) throw new AppError('AUTH_MFA_VERIFICATION_REQUIRED');
    const r = this.limits.assistant.check(a.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
    return this.svc.ask(a, ask.parse(raw).text);
  }
}
