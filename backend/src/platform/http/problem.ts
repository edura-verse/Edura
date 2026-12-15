import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError, problem } from '../errors/app-error.js';
import type { ErrorCode } from '../errors/error-codes.js';

/** Fallback for errors that did not come from our code (framework, parser, 404 routing). */
const BY_STATUS: Record<number, ErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'AUTH_UNAUTHENTICATED',
  403: 'AUTHZ_PERMISSION_DENIED',
  404: 'RESOURCE_NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'RESOURCE_CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const PG_CHECK_VIOLATION = '23514';
const PG_NOT_NULL_VIOLATION = '23502';
const PG_RLS_VIOLATION = '42501';
const PG_DATA_EXCEPTION = '22';

function pgField(err: unknown, key: 'column' | 'constraint'): string | undefined {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const c = (e as Record<string, unknown>)[key];
    if (typeof c === 'string') return c;
  }
  return undefined;
}

function pgCode(err: unknown): string | undefined {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const c = (e as { code?: unknown }).code;
    if (typeof c === 'string' && /^[0-9A-Z]{5}$/.test(c)) return c;
  }
  return undefined;
}

/** Converts every thrown error into one catalogued problem+json response. Internals never leak. */
declare module 'fastify' {
  interface FastifyRequest {
    /** The problem code this request was answered with, if it failed. */
    errorCode?: string;
  }
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('http');

  catch(err: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<FastifyReply>();
    const requestId = http.getRequest<FastifyRequest>().id;

    let body = problem('INTERNAL_ERROR', undefined, requestId);
    if (err instanceof AppError) {
      body = problem(err.code, err.detail, requestId);
      if (err.retryAfterS) void reply.header('retry-after', String(err.retryAfterS));
    } else if (err instanceof ZodError) {
      const issues = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      body = problem('VALIDATION_FAILED', issues, requestId);
    } else if (pgCode(err) === PG_NOT_NULL_VIOLATION && pgField(err, 'column') === 'campus_id') {
      // A campus-owned row created at organization level (spec §3.3, fail closed).
      body = problem('CAMPUS_NOT_SELECTED', undefined, requestId);
    } else if (pgField(err, 'constraint') === 'campus_shared_owner_only') {
      // Migration 0021: only the owner may share a record with all campuses.
      body = problem('CAMPUS_SHARED_OWNER_ONLY', undefined, requestId);
    } else if (pgField(err, 'constraint')?.endsWith('_campus_clash')) {
      body = problem('CAMPUS_KEY_CLASH', undefined, requestId);
    } else if (pgCode(err) === PG_RLS_VIOLATION) {
      body = problem('AUTHZ_PERMISSION_DENIED', undefined, requestId);
    } else if (pgCode(err) === PG_UNIQUE_VIOLATION || pgCode(err) === PG_FK_VIOLATION) {
      body = problem('RESOURCE_CONFLICT', undefined, requestId);
    } else if (pgCode(err) === PG_CHECK_VIOLATION || pgCode(err)?.startsWith(PG_DATA_EXCEPTION)) {
      // Class 22 is bad input that got past the checks: a NUL byte, a date that does not exist, a number too large.
      body = problem('VALIDATION_FAILED', undefined, requestId);
    } else {
      const status =
        err instanceof HttpException
          ? err.getStatus()
          : (err as { statusCode?: unknown })?.statusCode;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        body = { ...problem(BY_STATUS[status] ?? 'BAD_REQUEST', undefined, requestId), status };
      } else {
        this.log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      }
    }
    // For the security observer (app.ts onResponse), which only sees the status otherwise.
    http.getRequest<FastifyRequest>().errorCode = body.code;
    void reply.status(body.status).header('content-type', 'application/problem+json').send(body);
  }
}
