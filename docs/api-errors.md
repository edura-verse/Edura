# API error codes

Mirrors `backend/src/platform/errors/error-codes.ts` (the single source of truth). Update this page by hand when the catalog changes; a test fails if the two disagree (missing code, extra code, or different HTTP status).

## Response format

Every error is `application/problem+json` (RFC 9457):

```json
{
  "type": "urn:edura:error:AUTH_INVALID_CREDENTIALS",
  "title": "The credentials are invalid",
  "status": 401,
  "code": "AUTH_INVALID_CREDENTIALS",
  "detail": null,
  "requestId": "req-1"
}
```

- Clients branch on **`code`**. `title` and `detail` are for humans and may change; `detail` carries field errors for `VALIDATION_FAILED`.
- Codes are UPPER_SNAKE, domain-prefixed, **never renamed or reused** once released; each maps to exactly one HTTP status.
- Internal failures are always `INTERNAL_ERROR` with no internals exposed; `requestId` correlates with server logs.
- Database unique-constraint violations surface as `RESOURCE_CONFLICT`; framework errors (unknown route, malformed body) map to the generic codes by status.
- New errors: add the code to the catalog, throw `new AppError('CODE')`, add a row here. Throwing bare Nest exceptions is rejected by a test.

## Generic

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `BAD_REQUEST` | 400 | The request is malformed |
| `VALIDATION_FAILED` | 400 | The request body or parameters failed validation |
| `RESOURCE_NOT_FOUND` | 404 | The resource was not found |
| `METHOD_NOT_ALLOWED` | 405 | The HTTP method is not allowed for this resource |
| `RESOURCE_CONFLICT` | 409 | The request conflicts with the current state |
| `PAYLOAD_TOO_LARGE` | 413 | The request body is too large |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The content type is not supported |
| `RATE_LIMITED` | 429 | Too many requests; try again later |
| `ORIGIN_NOT_ALLOWED` | 403 | The request origin is not allowed |
| `INTERNAL_ERROR` | 500 | An unexpected error occurred |
| `SERVICE_NOT_READY` | 503 | The service is not ready |
| `SERVICE_UNAVAILABLE` | 503 | The service is temporarily unavailable |

## Authentication

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `AUTH_UNAUTHENTICATED` | 401 | A valid session is required |
| `AUTH_INVALID_CREDENTIALS` | 401 | The credentials are invalid |
| `AUTH_MFA_CODE_REQUIRED` | 401 | A one-time or recovery code is required to sign in |
| `AUTH_MFA_INVALID_CODE` | 401 | The one-time code is invalid or already used |
| `AUTH_MFA_VERIFICATION_REQUIRED` | 403 | Multi-factor authentication must be completed before this action |
| `AUTH_MFA_ALREADY_ENABLED` | 409 | Multi-factor authentication is already enabled |
| `AUTH_MFA_NOT_STARTED` | 409 | Multi-factor enrolment has not been started |

## Tenancy

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `TENANT_NOT_A_MEMBER` | 403 | The user is not a member of that institution |
| `TENANT_NOT_SELECTED` | 403 | Select an institution before using this resource |
| `TENANT_MISMATCH` | 403 | The requested institution does not match the session |

## Authorization

| Code | HTTP | Meaning |
| ---- | ---- | ------- |
| `AUTHZ_PERMISSION_DENIED` | 403 | You do not have permission to perform this action |
| `AUTHZ_ROUTE_UNDECLARED` | 403 | The route has no access declaration (denied by default) |
| `ROLE_UNKNOWN_PERMISSION` | 400 | The role references a permission that does not exist |
| `ROLE_GRANT_EXCEEDS_HELD` | 403 | A role cannot grant permissions the actor does not hold |
