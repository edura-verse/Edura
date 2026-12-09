import {
  Body,
  type CallHandler,
  Controller,
  type ExecutionContext,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { PhoneAlertsService, type Seen } from '../application/phone-alerts.service.js';

const seen = (a: AuthContext, req: FastifyRequest): Seen => ({
  institutionId: a.institutionId as string,
  userId: a.userId,
  sessionId: a.sessionId,
  ua: req.headers['user-agent'],
  ip: req.ip,
});

const pingBody = z.object({
  deviceId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  touch: z.boolean(),
  coarse: z.boolean(),
  location: z.union([
    z.enum(['denied', 'unavailable']),
    z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracy: z.number().min(0).max(100_000),
    }),
  ]),
});

/**
 * Signal 1 of the phone alerts (spec 2026-12-05 part B): every signed-in student request from a
 * phone or tablet counts as a sighting (throttled to one a minute per session). Fire-and-forget.
 */
@Injectable()
export class PhoneSightingInterceptor implements NestInterceptor {
  private readonly log = new Logger('phone-alerts');
  constructor(@Inject(PhoneAlertsService) private readonly phones: PhoneAlertsService) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const a = req.auth;
    if (a?.institutionId && !a.viaMcp && a.roles.includes('student'))
      void this.phones
        .serverSighting(seen(a, req))
        .catch((e) => this.log.warn(`sighting: ${(e as Error).message}`));
    return next.handle();
  }
}

@Controller()
export class PhonesController {
  constructor(@Inject(PhoneAlertsService) private readonly phones: PhoneAlertsService) {}

  /** Signal 2: the open page on a student's device, on load and every 5 minutes in school hours. */
  @SessionOnly()
  @RequireFeature('phone_alerts')
  @Post('presence')
  @HttpCode(200)
  presence(@Auth() a: AuthContext, @Body() raw: unknown, @Req() req: FastifyRequest) {
    if (!a.roles.includes('student')) return { recorded: false };
    return this.phones.pageSighting(seen(a, req), pingBody.parse(raw));
  }

  /** Administrators (academics:manage) see the whole school; class teachers their own class. */
  @SessionOnly()
  @RequireFeature('phone_alerts')
  @Get('phones')
  list(@Auth() a: AuthContext, @Query() q: unknown) {
    if (a.roles.every((r) => r === 'student' || r === 'guardian'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    const date = z.object({ date: isoDate.optional() }).parse(q).date;
    return this.phones.list(actorOf(a), date, a.permissions.has('academics:manage'));
  }

  @SessionOnly()
  @RequireFeature('phone_alerts')
  @Post('phones/:id/collected')
  @HttpCode(204)
  async collected(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.phones.close(
      actorOf(a),
      uuid.parse(id),
      'collected',
      a.permissions.has('academics:manage'),
    );
  }

  @RequirePermission('academics:manage')
  @RequireFeature('phone_alerts')
  @Post('phones/:id/school-device')
  @HttpCode(204)
  async schoolDevice(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.phones.close(actorOf(a), uuid.parse(id), 'school_device', true);
  }
}
