import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { AuthService } from './modules/identity/application/auth.service.js';
import { SessionService } from './modules/identity/application/sessions.service.js';
import { AuthController } from './modules/identity/http/auth.controller.js';
import { TenancyService } from './modules/tenancy/application/tenancy.service.js';
import { AuthGuard, SESSION_RESOLVER } from './platform/authz/access.js';
import { AccessCheck } from './platform/authz/access-check.js';
import { RolesController } from './platform/authz/roles.controller.js';
import type { Env } from './platform/config/env.js';
import { ENV } from './platform/config/tokens.js';
import { createDb, Db } from './platform/db/db.js';
import { HealthController } from './platform/http/health.controller.js';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [DiscoveryModule],
      controllers: [HealthController, AuthController, RolesController],
      providers: [
        { provide: ENV, useValue: env },
        { provide: Db, useFactory: () => createDb(env.DATABASE_URL, env.PLATFORM_DATABASE_URL) },
        TenancyService,
        SessionService,
        AuthService,
        { provide: SESSION_RESOLVER, useExisting: SessionService },
        { provide: APP_GUARD, useClass: AuthGuard },
        AccessCheck,
      ],
      exports: [Db, TenancyService, SessionService],
    };
  }
}
