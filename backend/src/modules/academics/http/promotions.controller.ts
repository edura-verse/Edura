import { Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { PromotionsService } from '../application/promotions.service.js';
import { text, uuid } from './schemas.js';

const decide = z.object({
  fromSessionId: uuid,
  toSessionId: uuid,
  fromClassId: uuid,
  decisions: z
    .array(
      z.object({
        studentUserId: uuid,
        action: z.enum(['promoted', 'repeated', 'transferred', 'left']),
        toClassId: uuid.optional(),
        note: text(300).optional(),
      }),
    )
    .min(1)
    .max(500),
});
const cand = z.object({ classId: uuid, sessionId: uuid });

@Controller('promotions')
export class PromotionsController {
  constructor(@Inject(PromotionsService) private readonly svc: PromotionsService) {}

  @RequirePermission('academics:manage')
  @Get('candidates')
  candidates(@Auth() a: AuthContext, @Query() q: unknown) {
    const c = cand.parse(q);
    return this.svc.candidates(actorOf(a), c.classId, c.sessionId);
  }

  @RequirePermission('academics:manage')
  @Post()
  @HttpCode(200)
  decide(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.decide(actorOf(a), decide.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Get('history')
  history(@Auth() a: AuthContext) {
    return this.svc.history(actorOf(a));
  }

  @RequirePermission('academics:manage')
  @Get('report')
  report(@Auth() a: AuthContext) {
    return this.svc.report(actorOf(a));
  }
}
