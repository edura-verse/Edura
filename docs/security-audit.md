# Security Audit: M0/M1 code review

Date: 2026-11-05 · Scope: all code in `backend/`, `database/`, `frontend/web`, Docker/compose, CI · Method: manual review as a security engineer against OWASP ASVS L2 / API Top 10 themes (authentication, session management, access control, input handling, cryptography, configuration, rate limiting, multi-tenancy), followed by fixes and permanent tests. Not a substitute for the external penetration test planned in M10. No claim of legal compliance.

## Findings and status

| # | Severity | Finding | Fix | Permanent test |
| - | -------- | ------- | --- | -------------- |
| 1 | High | Rate limiting existed only on login | Broad per-IP limit on every request (health probes exempt), per-user and per-institution limits after authentication, tight limits on login and MFA-code guessing; `429 RATE_LIMITED` with `Retry-After`; bounded memory | `security.test.ts` (IP, user, tenant, MFA), `rate-limit.test.ts` |
| 2 | High | The tenant-facing API process was handed the cross-tenant database role (compose passed it to the API) | API environment schema no longer accepts `PLATFORM_DATABASE_URL`; compose gives the API only the restricted runtime URL | `security.test.ts` (config safety) |
| 3 | High | `trustProxy` was `true` in production, so any client could spoof `X-Forwarded-For` and evade per-IP limits | Trust is a list of proxy addresses (`TRUSTED_PROXIES`, default empty = trust none), never "all" or a hop count (superseded 2026-11-07, see below) | `security.test.ts` (spoofing cannot evade the limit) |
| 4 | Medium | API bound to all interfaces; compose published ports on all interfaces | API binds `127.0.0.1` by default (`HOST`); compose publishes ports on loopback only | env test; compose reviewed |
| 5 | Medium | MFA recovery codes were unsalted SHA-256 of 50-bit values: crackable offline within minutes if the database leaked | 75-bit codes, stored as HMAC-SHA256 under a key derived (HKDF) from `APP_ENCRYPTION_KEY`; single-use, atomic | `mfa.test.ts`, `secretbox.test.ts` |
| 6 | Medium | Encrypted MFA secrets were not bound to their owner (a database writer could swap ciphertexts between users) | AES-GCM additional authenticated data = user id | `secretbox.test.ts` |
| 7 | Medium | Sessions were not rotated on MFA enrolment; a hijacked pre-enrolment session survived | New session issued on enrolment, old and all other sessions revoked | `mfa.test.ts` |
| 8 | Medium | Database defaults: public schema grants, no timeouts, no fixed `search_path` | `PUBLIC` removed from the schema; only the migrator may create objects; per-role statement, lock and idle-in-transaction timeouts; fixed `search_path` | `hardening.test.ts` |
| 9 | Medium | Nothing forced TLS to the database in production | `DATABASE_SSL=require` is mandatory when `NODE_ENV=production` (startup fails otherwise); certificate verification on | `security.test.ts` |
| 10 | Low | API lacked security headers, body size and time limits | Restrictive headers on every response, HSTS in production, 256 KiB body limit, 30 s request timeout | `security.test.ts` |
| 11 | Low | Clearing a `__Host-` cookie without `Secure` would be ignored by browsers, so logout would not clear it in production | One shared cookie-options helper for set and clear | `cookie.test.ts` |
| 12 | Low | No password policy on account creation | 10 to 256 characters, not equal to the email (length-based, per NIST 800-63B) | `password.test.ts` |
| 13 | Info | Frontend must never hold secrets; logins must be checked server-side on every page | Frontend reads only `NODE_ENV` and the server-only `API_ORIGIN` (and, since 2026-11-07, `CLIENT_IP_HEADER`, a header name); browser talks to its own origin and Next proxies to the API; every page calls `requireSession()` (backend revalidates every request) | `security-hygiene.test.ts` (no secrets, `.env` untracked, allow-listed env, every page checked), route sweep in `security.test.ts` |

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

## Review 2026-11-07: tenant isolation and encryption

Scope: every path that runs without tenant context (`db.global`, `withUser`, `SECURITY DEFINER` functions), the RLS inventory, data at rest, and every network hop.

| # | Severity | Finding | Fix | Permanent test |
| - | -------- | ------- | --- | -------------- |
| 14 | Medium | Archiving a person in organization A revoked their sessions in **every** organization (cross-tenant effect; suspend was already scoped) | Revocation limited to sessions opened for the archiving institution | `people.test.ts` (archiving in A never signs them out of B; verified failing without the fix) |
| 15 | Medium | Children's and staff contact data (student phone, address, emergency contact; guardian and staff phones) stored in plaintext: readable from any dump, backup or replica | AES-256-GCM per value under an HKDF subkey (`pii:v1`), authenticated data = `institutionId:userId`, so a value copied into another tenant's or person's row cannot be opened; `pnpm db:encrypt-pii` encrypts existing rows (idempotent, audited) | `people.test.ts` (ciphertext at rest, opens only for its own tenant and person) |
| 16 | Medium | Nothing forced TLS on the web-to-API hop that carries session cookies | Web app refuses to start in production unless `API_ORIGIN` is `https://` or loopback | manual (guard in `frontend/web/lib/api-origin.ts`) |
| 17 | Low | Signed-in pages redirected to sign-in only after rendering began | `frontend/web/proxy.ts` asks the backend for the session before any signed-in page renders (pages still call `requireSession()`) | manual |
| 18 | Low | `.env` was group/world-readable (0664) | `chmod 600` | n/a (local) |

Verified sound: all 55 tenant tables have forced RLS (inventory test); `db.global` touches only the global identity tables (`users`, `credentials`, `sessions`, MFA) filtered by a verified user, the institution lookup by school code, and the sign-up function; the sign-up `SECURITY DEFINER` function sets and clears its own tenant, fixes `search_path` and is executable only by `app_runtime`; administrator password resets refuse accounts that belong to another institution; staff routes accept ids only inside RLS; family routes take scope from the session, never from the client.

Encryption in transit: browser to web (HTTPS with HSTS and `Secure` cookies in production), web to API (finding 16), API to PostgreSQL (`DATABASE_SSL=require` with certificate verification, finding 9). At rest: passwords argon2id, session tokens SHA-256, MFA secrets and contact data AES-256-GCM; whole-disk and backup encryption are hosting controls (`infra-architecture.md`).

Open: names, emails, marks and attendance remain plaintext columns because the app sorts, searches and joins on them (protected by RLS, role grants and disk encryption); the signup form reveals whether an email is registered (rate-limited); server-rendered pages reach the API from the web server's IP, so the per-IP limit counts them together.

## Review 2026-11-07: campuses (multi-campus Slice 1)

Organizations can have several campuses. Campus isolation inside one organization is enforced by the database, in addition to (never instead of) organization isolation.

| Control | How | Permanent test |
| ------- | --- | -------------- |
| Campus rule | RESTRICTIVE row-level-security policies `TO app_runtime` on 32 campus-owned and 12 org-default tables (migration 0012); they only narrow `tenant_isolation` | `rls.test.ts`: inventory (every tenant table classified, policies match), generic isolation for every campus-owned table (invisible, undeletable, cannot be pushed into another campus), org defaults readable everywhere and writable only at organization level |
| Fail closed | `campus_id` defaults to the session's active campus; at organization level a campus-owned insert has no campus and fails `NOT NULL`, mapped to `CAMPUS_NOT_SELECTED`; a session with no campus is refused by `actorOf` | `rls.test.ts`, `campuses.test.ts` |
| Server-decided level | `POST /v1/auth/scope` checks the target against campuses computed from the member's role assignments, rotates the token and revokes the old one; a forged or foreign campus id answers `CAMPUS_NOT_ALLOWED` | `campuses.test.ts` (teacher cannot leave their campus, cannot reach org level or another organization's campus; old token 401) |
| Narrow organization-wide scope | `ALL_CAMPUSES` allowed only in a pinned list of files | `security-hygiene.test.ts` |
| Hand-built actors removed | three controllers built tenant actors without `actorOf` (and so would have skipped campus scope); all now go through it | type-checked (`Actor.campus` is required) |

| Staff scoped per campus | One predicate (`memberInScope`) on the staff list, member list and every per-member guard: outside the campus a member is "not found", never "exists but forbidden" | `campus-scope.test.ts` |
| Audit per campus | `audit_log.campus_id` stamped from the session (old rows backfilled to Main campus, migration 0014); inside a campus only that campus's and organization-level entries are readable (migration 0013) | `campus-scope.test.ts` |
| Organization level is safe to browse | Every non-public GET route is swept as a multi-campus owner at organization level: no 500, no `CAMPUS_NOT_SELECTED` | `campus-scope.test.ts` |

Residual: `app.campus_id` and `app.org_level`, like `app.tenant_id`, can be set by any SQL running as the runtime role; the single `withTenant` boundary is the only place that sets them.

## Review 2026-11-07: caching, rate limits, one-time codes, ports

| # | Severity | Finding | Fix | Permanent test |
| - | -------- | ------- | --- | -------------- |
| 19 | High | Every visitor reached the API through the web server, so the API saw one IP (loopback) for everyone: the per-IP and login-per-IP limits were one shared budget, letting a single attacker lock every user out of sign-in. Setting a hop count would not have helped: the web server passed a visitor's own `X-Forwarded-For` through unchanged, so it was spoofable | The web proxy writes the visitor's real IP into `X-Forwarded-For` on every API call (the `/api` rewrite and server-side fetches), replacing what the visitor sent. In production the IP comes from the edge header named by `CLIENT_IP_HEADER` (Cloudflare `cf-connecting-ip`); the web app refuses to start without it. The API believes `X-Forwarded-For` only from `TRUSTED_PROXIES` addresses and only the entry the proxy appended | `security.test.ts` (listed proxy: separate budgets per visitor, a prepended fake address is ignored; unlisted: spoofing has no effect), `security-hygiene.test.ts` (env allow-list) |
| 20 | Medium | No ceiling on changes per person, and none on page requests to the web server | `RATE_LIMIT_USER_WRITES_PER_MINUTE` (default 60) on POST/PUT/PATCH/DELETE per signed-in person; the web proxy limits page and navigation requests to 600 per visitor IP per minute (`429` with `Retry-After`) | `security.test.ts` (writes); web limit checked manually |
| 21 | Medium | A sign-in, sign-up or change-password form submitted before its script loaded fell back to a GET, putting the email and password in the address bar and history | These forms use `method="post"`; the URL mask never remembers a query string for public pages | manual (headless browser with scripts off: no password in history or cookies) |
| 22 | Low | Application roles had no connection ceiling: a leak or flood could take every PostgreSQL slot, locking administrators out | `CONNECTION LIMIT` 80 / 10 / 5 for runtime / platform / migrator (below the default 100) | `hardening.test.ts` |

| Control | How | Permanent test |
| ------- | --- | -------------- |
| One-time code quota | At most 3 codes per hour and 7 per rolling 24 hours, per destination and per account, counted in the database (survives restarts), serialised with advisory locks | `otp.test.ts` |
| One-time codes unreadable at rest | Destination and code stored only as HMAC-SHA256 under an HKDF subkey (`otp-v1`); a code expires after 10 minutes, verifies once, and burns after 5 wrong tries | `otp.test.ts` (no phone number or code in the stored row) |
| Access cache never delays a lock-out | The session row, membership status and institution status are read on every request; only the derived permissions and campuses are cached (15 s), and granting or removing a role clears them at once | `auth-http.test.ts` (removal and suspension deny the next request), `security.test.ts` (role granted or removed applies on the next request; fails without the clearing) |
| Least-privilege containers | API and migration containers drop all Linux capabilities, cannot gain privileges, and run read-only; PostgreSQL cannot gain privileges | compose reviewed (`docker compose config`); not run here (no Docker daemon) |

Residual: the one-time code service has no delivery channel yet (no email or SMS provider chosen), so nothing sends codes today. Locally `x-forwarded-for` is still the visitor-supplied value when one is sent (development only; production requires `CLIENT_IP_HEADER`). Email addresses and names are still stored in plaintext: email is the sign-in lookup key, so encrypting it needs a keyed-hash lookup column and changes to the sign-up database functions (its own reviewed change).

## Review 2026-11-25: Inbox, chat records and super-admin review

The owner asked that every chat be kept and that the super admin can read anyone's chats. Spec: `docs/superpowers/specs/2026-11-25-inbox-messaging-design.md`.

| Control | How | Permanent test |
| ------- | --- | -------------- |
| Chat record cannot be changed | `UPDATE` and `DELETE` on `dm_threads` and `dm_messages` revoked from `app_runtime` (migration 0035) | `messages.test.ts` (update and delete fail even for a participant) |
| Reading other people's chats needs review mode | `dm_participant_read` allows a non-participant only when the transaction set `app.dm_review = on`; only `GET /messages/review*` sets it, behind `settings:manage`. Writing stays participant-only (`dm_participant_write`) | `messages.test.ts` (no review mode: 0 rows; review mode: reads, cannot insert) |
| Every look is accountable | Each review search (with its filters) and each chat opened writes `messages.review.search` / `messages.review.open` to the audit log in the same transaction | `messages.test.ts` |
| People are told | The Messages page and every chat say messages are kept and may be reviewed | manual |
| Who may message whom is server-side | One SQL predicate (`startable`) drives the send check, the recipient list and messages to a role | `messages.test.ts` (allowed and refused pairs, campus administrators) |

Residual: anyone who can run SQL as `app_runtime` can set `app.dm_review` (as with every other `app.*` setting, the boundary is the application code, not the database role). Review reads are not limited to a campus: the super admin sees the whole organization by design.

## Review 2026-12-15: three-layer security (gate, identity, inside)

Spec: `docs/superpowers/specs/2026-12-15-three-layer-security-design.md`. Everything scores in `SECURITY_MODE=watch` first; only `on` delays, refuses or locks.

| Control | How | Permanent test |
| ------- | --- | -------------- |
| Heat per network, account, device and user | `platform/security/heat.ts`: decaying scores (half-life 30 min), tiers cold/warm/hot/burning, persisted to `security_state` every 5 s | `heat.test.ts`, `security-service.test.ts` |
| Gate | A banned address (honeypot route or canary key hit) gets 429 before any work; requests with a session cookie are never gated | `security-gate.test.ts` |
| Sign-in cooldown and tarpit | Strikes per account (1, 5, 15, 60 min up to 4 h) answered exactly like a wrong password; failures held up to 20 s on a hot network, successes never | `security-login.test.ts` |
| Trusted devices | `edura_device` cookie (400 days, hashed in `trusted_devices`): may sign in during a cooldown, never through a lock; unknown devices are refused while the account is hot; a new device is audited (`auth.new_device`) | `security-identity.test.ts` |
| Step-up | `@StepUp()` routes (roles, password resets, administrators, payment details, voucher delete, exports) need the password within 10 min (60 s when the user is hot); `POST /auth/step-up` answers 400, never 401 | `security-identity.test.ts`, `security-inside.test.ts` |
| Staff MFA | From `MFA_STAFF_ENFORCED_FROM`, every role but Edura's student and guardian roles needs MFA; such web sessions end after 60 min idle or 12 h | `security-mfa-roles.test.ts` |
| User heat | 403 (1), 20 distinct 404s a minute (5), user rate limit (3), 3rd+ export in 10 min (10), role grant / payment details / password reset (5), Owner write 00:00-05:00 organization time (2, 10 an hour). Burning revokes every session and locks the account | `security-inside.test.ts` |
| Audit tamper evidence | Hourly job seals each finished day per organization: `hash = sha256(prev_hash ‖ rows ordered (at, id))`, logged to Axiom; daily verify over 30 days logs `security.alert kind=audit_tamper`. `UPDATE`/`DELETE` on `audit_seals` revoked from both app roles | `security-inside.test.ts` |

Residual: the seal runs under each organization's tenant context (the API never holds the platform role and the portal is not deployed), so a compromised `app_runtime` could insert a seal ahead of time; it would then fail verification. A database owner can rewrite the seal chain too; the Axiom copy is the off-box witness. Heat lives in memory between flushes; up to 5 s is lost on a crash. Thresholds are first guesses until production has run in `watch`.

## Secrets rules (enforced by tests where possible)

1. Secrets live only in backend environment variables (`.env`, git-ignored, never pushed). There is no committed env template (owner decision 2026-11-06): `.env` is generated locally with random values (cloud.md, Local setup), `docker-compose.yml` reads every credential from it, and production refuses the formerly published local-dev key and `_dev` database passwords.
2. The frontend holds no keys and no secrets; `NEXT_PUBLIC_` is never used for anything sensitive; the browser only talks to its own origin.
3. Third-party API keys (future email, SMS, payments) are backend-only and reach the browser never.
4. Production secrets come from the deployment's secret store (`cloud.md` D3), not from files in the repository.
