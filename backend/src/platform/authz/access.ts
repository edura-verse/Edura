import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import type { Permission } from './permissions.js';

export interface AuthContext {
  sessionId: string;
  userId: string;
  institutionId?: string;
  institutionSlug?: string;
  membershipId?: string;
  permissions: ReadonlySet<string>;
  mfaVerified: boolean;
  /** True when any of the membership's roles requires MFA. */
  mfaRequired: boolean;
}

export type Access =
  | { kind: 'public' }
  | { kind: 'session' }
  | { kind: 'permission'; permission: Permission };

export const ACCESS_KEY = 'edura:access';

/** Every route MUST carry exactly one of these. A route with none is rejected at boot and at request time. */
export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies Access);
export const SessionOnly = () => SetMetadata(ACCESS_KEY, { kind: 'session' } satisfies Access);
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_KEY, { kind: 'permission', permission } satisfies Access);

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<FastifyRequest>().auth;
  if (!auth) throw new UnauthorizedException();
  return auth;
});

export interface SessionResolver {
  resolve(token: string): Promise<AuthContext | null>;
}
export const SESSION_RESOLVER = Symbol('SESSION_RESOLVER');

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SESSION_RESOLVER) private readonly sessions: SessionResolver,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!access) throw new ForbiddenException('route has no access declaration'); // deny by default
    if (access.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const token = req.cookies?.[this.env.SESSION_COOKIE_NAME];
    const auth = token ? await this.sessions.resolve(token) : null;
    if (!auth) throw new UnauthorizedException();

    // A client-supplied tenant is only a selector; it must match the verified session tenant.
    const selector = req.headers['x-tenant'];
    if (selector !== undefined) {
      const s = Array.isArray(selector) ? selector[0] : selector;
      if (s !== auth.institutionId && s !== auth.institutionSlug) {
        throw new ForbiddenException('tenant_mismatch');
      }
    }

    if (access.kind === 'permission') {
      if (!auth.institutionId) throw new ForbiddenException('no_active_institution');
      if (auth.mfaRequired && !auth.mfaVerified) throw new ForbiddenException('mfa_required');
      if (!auth.permissions.has(access.permission)) throw new ForbiddenException('forbidden');
    }
    req.auth = auth;
    return true;
  }
}
