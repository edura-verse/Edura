import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { AssessmentsService } from './modules/assessments/application/assessments.service.js';
import { AssessmentsController } from './modules/assessments/http/assessments.controller.js';
import { AttendanceService } from './modules/attendance/application/attendance.service.js';
import { AttendanceController } from './modules/attendance/http/attendance.controller.js';
import { CoursesService } from './modules/courses/application/courses.service.js';
import { CoursesController } from './modules/courses/http/courses.controller.js';
import { FeesService } from './modules/fees/application/fees.service.js';
import { FeesController } from './modules/fees/http/fees.controller.js';
import { AuthService } from './modules/identity/application/auth.service.js';
import { MfaService } from './modules/identity/application/mfa.service.js';
import { SessionService } from './modules/identity/application/sessions.service.js';
import { AuthController } from './modules/identity/http/auth.controller.js';
import { MeController } from './modules/me/http/me.controller.js';
import { PeopleService } from './modules/people/application/people.service.js';
import { PeopleController } from './modules/people/http/people.controller.js';
import { TenancyService } from './modules/tenancy/application/tenancy.service.js';
import { SignupController } from './modules/tenancy/http/signup.controller.js';
import { AuthGuard, SESSION_RESOLVER } from './platform/authz/access.js';
import { AccessCheck } from './platform/authz/access-check.js';
import { RolesController } from './platform/authz/roles.controller.js';
import type { Env } from './platform/config/env.js';
import { ENV } from './platform/config/tokens.js';
import { SecretBox } from './platform/crypto/secretbox.js';
import { createDb, Db } from './platform/db/db.js';
import { HealthController } from './platform/http/health.controller.js';
import { RateLimits } from './platform/http/rate-limits.js';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [DiscoveryModule],
      controllers: [
        HealthController,
        AuthController,
        SignupController,
        PeopleController,
        CoursesController,
        AttendanceController,
        AssessmentsController,
        FeesController,
        MeController,
        RolesController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        {
          provide: Db,
          useFactory: () => createDb(env.DATABASE_URL, undefined, env.DATABASE_SSL),
        },
        RateLimits,
        TenancyService,
        PeopleService,
        CoursesService,
        AttendanceService,
        AssessmentsService,
        FeesService,
        SessionService,
        AuthService,
        MfaService,
        { provide: SecretBox, useFactory: () => new SecretBox(env.APP_ENCRYPTION_KEY) },
        { provide: SESSION_RESOLVER, useExisting: SessionService },
        { provide: APP_GUARD, useClass: AuthGuard },
        AccessCheck,
      ],
      exports: [Db, TenancyService, SessionService],
    };
  }
}
