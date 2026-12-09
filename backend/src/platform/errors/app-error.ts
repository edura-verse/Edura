import { HttpException } from '@nestjs/common';
import { type CanonicalCode, canonicalCode, ERROR_CATALOG, type ErrorCode } from './error-codes.js';

/** Throw this (never a bare Nest exception) so every error carries a catalogued code. */
export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: unknown,
    /** Sets the Retry-After header (used by RATE_LIMITED). */
    readonly retryAfterS?: number,
  ) {
    super({ code }, ERROR_CATALOG[code].status);
  }
}

/** RFC 9457 problem document with Edura's stable `code` and Google's `canonicalCode` extensions. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  canonicalCode: CanonicalCode;
  detail?: unknown;
  requestId?: string;
}

export function problem(code: ErrorCode, detail?: unknown, requestId?: string): Problem {
  const { status, title } = ERROR_CATALOG[code];
  return {
    type: `urn:edura:error:${code}`,
    title,
    status,
    code,
    canonicalCode: canonicalCode(code),
    detail,
    requestId,
  };
}

/** A 400 that names the one field at fault. */
export const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', [{ path, message }]);
