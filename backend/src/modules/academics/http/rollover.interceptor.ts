import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { PromotionsService } from '../application/promotions.service.js';

/**
 * The year-end trigger: any signed-in request lets the organization's ended year roll over (no
 * scheduler: the host is off most nights). Fire-and-forget; PromotionsService throttles and logs.
 */
@Injectable()
export class RolloverInterceptor implements NestInterceptor {
  constructor(@Inject(PromotionsService) private readonly promotions: PromotionsService) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const id = ctx.switchToHttp().getRequest<FastifyRequest>().auth?.institutionId;
    if (id) void this.promotions.autoRollover(id);
    return next.handle();
  }
}
