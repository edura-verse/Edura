import { Controller, Get, Inject } from '@nestjs/common';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { DashboardService } from '../application/dashboard.service.js';

@Controller('dashboard')
export class DashboardController {
  constructor(@Inject(DashboardService) private readonly dashboard: DashboardService) {}

  /** The administration dashboard: needs the same permission that opens the people lists. */
  @RequirePermission('people:read')
  @Get()
  summary(@Auth() a: AuthContext) {
    return this.dashboard.summary(actorOf(a));
  }
}
