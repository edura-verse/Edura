/**
 * The ONLY place error codes are defined. Every API error is an `AppError` carrying one of these
 * codes; clients branch on `code`, never on `title`/`detail` text or on the HTTP status alone.
 *
 * Rules: codes are UPPER_SNAKE, prefixed by domain, stable once released (never renamed or reused;
 * retire by leaving the entry in place), and each maps to exactly one HTTP status.
 * docs/api-errors.md lists every code and a test keeps the two in sync.
 */
export const ERROR_CATALOG = {
  // ── Generic ──────────────────────────────────────────────────────────────
  BAD_REQUEST: { status: 400, title: 'The request is malformed' },
  VALIDATION_FAILED: { status: 400, title: 'The request body or parameters failed validation' },
  RESOURCE_NOT_FOUND: { status: 404, title: 'The resource was not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'The HTTP method is not allowed for this resource' },
  RESOURCE_CONFLICT: { status: 409, title: 'The request conflicts with the current state' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'The request body is too large' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, title: 'The content type is not supported' },
  RATE_LIMITED: { status: 429, title: 'Too many requests; try again later' },
  ORIGIN_NOT_ALLOWED: { status: 403, title: 'The request origin is not allowed' },
  INTERNAL_ERROR: { status: 500, title: 'An unexpected error occurred' },
  SERVICE_NOT_READY: { status: 503, title: 'The service is not ready' },
  SERVICE_UNAVAILABLE: { status: 503, title: 'The service is temporarily unavailable' },

  // ── Authentication ───────────────────────────────────────────────────────
  AUTH_UNAUTHENTICATED: { status: 401, title: 'A valid session is required' },
  AUTH_INVALID_CREDENTIALS: { status: 401, title: 'The credentials are invalid' },
  AUTH_MFA_CODE_REQUIRED: {
    status: 401,
    title: 'A one-time or recovery code is required to sign in',
  },
  AUTH_MFA_INVALID_CODE: { status: 401, title: 'The one-time code is invalid or already used' },
  AUTH_MFA_VERIFICATION_REQUIRED: {
    status: 403,
    title: 'Multi-factor authentication must be completed before this action',
  },
  AUTH_MFA_ALREADY_ENABLED: {
    status: 409,
    title: 'Multi-factor authentication is already enabled',
  },
  AUTH_MFA_NOT_STARTED: { status: 409, title: 'Multi-factor enrolment has not been started' },

  // ── Tenancy ──────────────────────────────────────────────────────────────
  TENANT_NOT_A_MEMBER: { status: 403, title: 'The user is not a member of that institution' },
  TENANT_NOT_SELECTED: { status: 403, title: 'Select an institution before using this resource' },
  TENANT_MISMATCH: { status: 403, title: 'The requested institution does not match the session' },

  // ── Authorization ────────────────────────────────────────────────────────
  AUTHZ_PERMISSION_DENIED: {
    status: 403,
    title: 'You do not have permission to perform this action',
  },
  AUTHZ_ROUTE_UNDECLARED: {
    status: 403,
    title: 'The route has no access declaration (denied by default)',
  },
  ROLE_UNKNOWN_PERMISSION: {
    status: 400,
    title: 'The role references a permission that does not exist',
  },
  ROLE_GRANT_EXCEEDS_HELD: {
    status: 403,
    title: 'A role cannot grant permissions the actor does not hold',
  },
} as const satisfies Record<string, { status: number; title: string }>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export const ERROR_CODES = Object.keys(ERROR_CATALOG) as ErrorCode[];
