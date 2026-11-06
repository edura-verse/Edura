# Security Audit: M0/M1 code review

Date: 2026-11-05 · Scope: all code in `backend/`, `database/`, `frontend/web`, Docker/compose, CI · Method: manual review as a security engineer against OWASP ASVS L2 / API Top 10 themes (authentication, session management, access control, input handling, cryptography, configuration, rate limiting, multi-tenancy), followed by fixes and permanent tests. Not a substitute for the external penetration test planned in M10. No claim of legal compliance.

## Findings and status

| # | Severity | Finding | Fix | Permanent test |
| - | -------- | ------- | --- | -------------- |
| 1 | High | Rate limiting existed only on login | Broad per-IP limit on every request (health probes exempt), per-user and per-institution limits after authentication, tight limits on login and MFA-code guessing; `429 RATE_LIMITED` with `Retry-After`; bounded memory | `security.test.ts` (IP, user, tenant, MFA), `rate-limit.test.ts` |
| 2 | High | The tenant-facing API process was handed the cross-tenant database role (compose passed it to the API) | API environment schema no longer accepts `PLATFORM_DATABASE_URL`; compose gives the API only the restricted runtime URL | `security.test.ts` (config safety) |
| 3 | High | `trustProxy` was `true` in production, so any client could spoof `X-Forwarded-For` and evade per-IP limits | Trust is a configured hop count (`TRUST_PROXY_HOPS`, default 0), never "all" | `security.test.ts` (spoofing cannot evade the limit) |
| 4 | Medium | API bound to all interfaces; compose published ports on all interfaces | API binds `127.0.0.1` by default (`HOST`); compose publishes ports on loopback only | env test; compose reviewed |
| 5 | Medium | MFA recovery codes were unsalted SHA-256 of 50-bit values: crackable offline within minutes if the database leaked | 75-bit codes, stored as HMAC-SHA256 under a key derived (HKDF) from `APP_ENCRYPTION_KEY`; single-use, atomic | `mfa.test.ts`, `secretbox.test.ts` |
| 6 | Medium | Encrypted MFA secrets were not bound to their owner (a database writer could swap ciphertexts between users) | AES-GCM additional authenticated data = user id | `secretbox.test.ts` |
| 7 | Medium | Sessions were not rotated on MFA enrolment; a hijacked pre-enrolment session survived | New session issued on enrolment, old and all other sessions revoked | `mfa.test.ts` |
| 8 | Medium | Database defaults: public schema grants, no timeouts, no fixed `search_path` | `PUBLIC` removed from the schema; only the migrator may create objects; per-role statement, lock and idle-in-transaction timeouts; fixed `search_path` | `hardening.test.ts` |
| 9 | Medium | Nothing forced TLS to the database in production | `DATABASE_SSL=require` is mandatory when `NODE_ENV=production` (startup fails otherwise); certificate verification on | `security.test.ts` |
| 10 | Low | API lacked security headers, body size and time limits | Restrictive headers on every response, HSTS in production, 256 KiB body limit, 30 s request timeout | `security.test.ts` |
| 11 | Low | Clearing a `__Host-` cookie without `Secure` would be ignored by browsers, so logout would not clear it in production | One shared cookie-options helper for set and clear | `cookie.test.ts` |
| 12 | Low | No password policy on account creation | 10 to 256 characters, not equal to the email (length-based, per NIST 800-63B) | `password.test.ts` |
| 13 | Info | Frontend must never hold secrets; logins must be checked server-side on every page | Frontend reads only `NODE_ENV` and the server-only `API_ORIGIN`; browser talks to its own origin and Next proxies to the API; every page calls `requireSession()` (backend revalidates every request) | `security-hygiene.test.ts` (no secrets, `.env` untracked, allow-listed env, every page checked), route sweep in `security.test.ts` |

Backend-enforced login (requirement "login check in the backend on every page"): every API route declares an access level or the app refuses to start (`AccessCheck`), unknown routes are denied, and a sweep test calls every non-public route without a session and requires `401`. The set of public routes is pinned to `GET /healthz`, `GET /readyz`, `POST /v1/auth/login`; adding another fails the test until a human updates it deliberately. The frontend check only chooses what to render; it grants nothing.

## Controls verified as sound (no change needed)

Parameterised queries throughout (Drizzle; no raw SQL built from input); argon2id with uniform login timing and responses; opaque, hashed, revocable session tokens with idle and absolute expiry and per-request membership re-verification; tenant derived from the verified session (client `X-Tenant` is only a selector and must match); forced row-level security with fail-closed policy, transaction-local tenant context and composite tenant foreign keys; append-only audit log; deny-by-default authorization with no-escalation role creation; TOTP verified against the RFC vector with replay protection; error responses never leak internals (single catalogued problem+json format, `docs/api-errors.md`); `pnpm audit` clean for production dependencies.

## Residual risks and open items

| Risk | Why it remains | Plan |
| ---- | -------------- | ---- |
| `users`, `credentials`, `sessions`, MFA tables have no row-level security (login must look them up before any tenant is known) | A flaw allowing arbitrary SQL could read password hashes | Parameterised access only today; consider a `SECURITY DEFINER` login lookup and column privileges before production |
| `app.tenant_id` can be set by any SQL running as the runtime role | Isolation depends on the single `withTenant` boundary in our code | Code review rule, table-inventory test, no raw `query()` export; external review in M10 |
| Per-IP limit (default 600/min) may throttle a whole campus behind one school IP | NAT sharing is normal for schools | Tunable via env; measure with pilot traffic; user and tenant limits already provide finer control |
| Rate limits are per process | Single node today | Shared store when a second node exists (`cloud.md` D6) |
| CSP allows inline scripts and styles in the web app | Next.js needs nonces for strict CSP | Nonce-based CSP before production |
| No password change/reset, account lockout notices, breached-password check, or session list yet | Not built yet | Tracked for the remaining M1 work |
| Requests with no `Origin` header skip the CSRF origin check | Only non-browser clients omit it; browsers also send `SameSite=Lax` cookies only on safe cross-site requests | Accepted; revisit with the platform-admin app |
| GitHub Actions pinned to version tags, not commit SHAs | Convenience | Dependabot added; pin SHAs before production |
| Docker image and compose stack not run here (no Docker daemon) | Environment limit | Verify on a machine with Docker; CI runs tests only |
| Web proxy hides the API origin but the API IP seen by rate limits is the proxy's unless `TRUST_PROXY_HOPS=1` | Deployment detail | Set the hop count when a proxy is in front (documented in `.env.example`) |

## Secrets rules (enforced by tests where possible)

1. Secrets live only in backend environment variables (`.env`, git-ignored, never pushed). There is no committed env template (owner decision 2026-11-06): `.env` is generated locally with random values (cloud.md, Local setup), `docker-compose.yml` reads every credential from it, and production refuses the formerly published local-dev key and `_dev` database passwords.
2. The frontend holds no keys and no secrets; `NEXT_PUBLIC_` is never used for anything sensitive; the browser only talks to its own origin.
3. Third-party API keys (future email, SMS, payments) are backend-only and reach the browser never.
4. Production secrets come from the deployment's secret store (`cloud.md` D3), not from files in the repository.
