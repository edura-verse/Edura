# Three-layer security: design

Branch `feat/three-layer-security` (worktree `~/Eduverse-security`, off `origin/main` 4858f98). Status: **spec for owner review**; no code written. Completed 2026-12-15 after reading the code it touches; every file and route named below was checked to exist.

## Goal

Make taking over any account, or doing something unauthorised, slow and expensive, and make sure the owner hears about it. All decisions are enforced in the backend; clients are never trusted and only carry what the backend hands them.

Owner decisions (2026-12-15):

- All logins get all three layers ("every login").
- MFA is scaled by role and risk: mandatory for staff, admins, teachers and Owners; guardians and students are not forced into a second step.
- The "trap loop" is server-side only: escalating delay and cooldown, honeypots, decoys. No proof-of-work (it would break old app builds and bots ignore our UI).
- Three PRs, in order, none merged by Claude (owner approves every merge).

Assumption (correct me): alerts go to Axiom (`security.alert` log line) and the `security_events` table until a mail provider exists; the owner sets up the Axiom notifier.

## Decisions for the owner

Things this revision chose or changed from the first draft. Each needs a yes or a change.

1. **A burning user gets a timed lock, not an indefinite freeze.** `users.status` only allows `active` and `disabled`, and nothing in the backend ever sets `disabled`, so there is no unfreeze path to reuse. A false positive on an organization's only Owner would lock the whole organization out until someone edits the database. The lock reuses the ban mechanism: 60 minutes, doubling on repeat, at most 24 h, sessions revoked, self-clearing. No schema change to `users`.
2. **Teachers now need MFA, which contradicts `docs/security.md`** ("optional for teachers"). PR 3 updates that row. Enrolment stays on the website: the Flutter app already sends MFA-required users to "finish on the website" and its sign-in screen already asks for the code. Say so if you want an in-app enrolment screen instead (more Flutter work in PR 2).
3. **Exports are not step-up-protected in PR 2.** The three export buttons are plain `<a href>` downloads, so a step-up refusal would show a raw error page. PR 3 turns them into a fetch-and-save helper that can show the password dialog, then marks them.
4. **`SECURITY_MODE` stays `watch` in production until PR 2 is deployed.** The account cooldown (Layer 1) is only safe once trusted devices (Layer 2) can bypass it.
5. **Point values and thresholds below are starting guesses**, tuned in `watch` mode on real traffic before `on`.

## Fixed constraints

- Tenant isolation: a **valid session or trusted device is never blocked by network heat**. Many schools share one IP, so IP heat only ever delays or refuses anonymous requests, and failures are what get delayed, never successes.
- Hot path stays fast: the DB is a long round trip away. Per-minute ceilings stay in memory (`platform/http/rate-limit.ts`, restart resets them). Only heat, lockouts, bans and events are persisted, written behind an in-memory map that is the read source.
- Single API node (as `rate-limit.ts` already states). `ponytail:` in-process map; move to a shared store when a second node exists.
- Outside the attacker's view everything is `RATE_LIMITED` (429 + Retry-After) or `AUTH_INVALID_CREDENTIALS`. Tiers, thresholds and bans are never named in a response.
- **The client IP must be real.** Heat is only scored for public addresses. A loopback, private or unparseable `req.ip` means the proxy chain is misconfigured (the web app forwards the visitor's address in `x-forwarded-for`, trusted through `TRUSTED_PROXIES`); it is never scored and raises one `security.alert` per hour. Otherwise one bad actor would heat every user at once. `ipKey()` already folds IPv6 to a /64 and unmaps IPv4.
- Never touch the owner's uncommitted files in `~/Eduverse`. New routes need access declarations (`@Public()` etc.; an undeclared route is refused with `AUTHZ_ROUTE_UNDECLARED`).
- Standing rules: user guide + assistant manual regenerated for visible changes (ask first if the generated files have uncommitted changes that are not ours); web and Flutter message for every new error code (`canonicalCode` is derived from the HTTP status automatically); Flutter parity; migration numbers taken at build time.

## Data model

All new tables except `audit_seals` are platform-level and are read and written with `db.global` like `sessions`. None of them may have an `institution_id` column: `test/rls-inventory.test.ts` demands forced tenant RLS from any table that does. `audit_seals` does have one, so it is a normal tenant table (`enable_tenant_rls`; the platform role already reads every tenant through the `platform_all` policy that call adds). New tables get CRUD for `app_runtime` and `app_platform` by default privileges (migration 0001). Migration files live in `database/migrations/`. Main ends at 0058 and PR #137 holds 0059 to 0068: take the next free number at build, and give the journal entry a `when` later than the latest on main (drizzle skips older ones). One migration per PR.

| Table | PR | Columns | Notes |
| --- | --- | --- | --- |
| `security_state` | 1 | `key` pk, `score` real, `scored_at`, `strikes` int (consecutive failures), `bans` int (drives the doubling), `cooldown_until` null, `locked_until` null, `updated_at` | heat, cooldown and bans per key. A cooldown can be bypassed by a trusted device; a lock or ban never can |
| `security_events` | 1 | `id` uuidv7, `at`, `kind`, `key`, `tier` null, `user_id` null, `request_id` null, `meta` jsonb | swept after 90 days; never holds passwords, tokens, codes. An institute id, when there is one, goes in `meta` |
| `canary_tokens` | 1 | `token_hash` pk, `kind` (`mcp`/`api_key`), `issued_to` (the ip key that got it), `created_at` | hashes also kept in an in-memory set |
| `trusted_devices` | 2 | `user_id` (cascade), `device_hash`, `first_seen`, `last_seen`; pk both | swept after 400 days unused |
| `sessions.step_up_at` | 2 | nullable timestamptz | read in the same query `resolve()` already runs |
| `audit_seals` | 3 | `institution_id`, `day`, `row_count`, `hash`, `sealed_at`; pk `(institution_id, day)` | `REVOKE UPDATE, DELETE` from both roles, like `audit_log` |

## Shared core (PR 1)

`backend/src/platform/security/`:

- **HeatService.** Score per key: `ip:<ipKey>` and `acct:<userId>` (PR 1), `dev:<deviceHash>` (PR 2), `user:<userId>` (PR 3). Exponential decay, half-life 30 min. Tiers: cold < 10 ≤ warm < 30 ≤ hot < 100 ≤ burning. An `ip:` key never exceeds **hot** except through honeypot or canary hits, which ban for 15 min and double on repeat (max 24 h).
- **Starting points:**

  | Event | adds to `ip:` | adds to `acct:` |
  | --- | --- | --- |
  | wrong password, known account | 0.1 | 5 |
  | sign-in for an unknown account | 2 | n/a |
  | wrong MFA code at sign-in | 1 | 8 |
  | origin/CSRF rejection | 5 | n/a |
  | any rate-limit refusal | 2 | n/a |
  | session cookie that fails validation | 0.05 | n/a |
  | 20 or more 403/404 on distinct ids in a minute | 5, once a minute | n/a |
  | honeypot or canary hit | straight to burning | n/a |

  The session-cookie line is deliberately tiny: a school's cookies all expire overnight, so 200 students opening the app at 8 am each send one stale cookie (200 × 0.05 = 10, warm). Check: a school morning, 200 students each mistyping once, scores 20 (warm, never hot). A bot walking 100 unknown usernames scores 200 (capped at hot) within minutes.
- **Persistence.** In-memory `Map` is the read source. Dirty keys are flushed in one upsert every 5 s, loaded again at boot (rows with score above 0.5 or a live `cooldown_until` or `locked_until`), swept hourly (score under 0.5, nothing live, untouched 24 h, which also resets `bans`). Timer pattern: `setInterval(...).unref()` cleared in `onModuleDestroy`, as in `recordings.service.ts`.
- **security_events** row plus one `security.alert` structured log line (to Axiom) per tier change, ban, lock and honeypot hit. IP stored as `ipKey`.
- **Env:** `SECURITY_MODE=off|watch|on` (default `watch`: score and log, never delay, refuse or lock; honeypots still answer), `MFA_STAFF_ENFORCED_FROM` (ISO date, unset = off), `TARPIT_MAX_HELD` (default 200).

## Layer 1: the gate (PR 1)

1. **Gate hook** in `app.ts`: a new `onRequest` hook registered between the origin check and the per-IP ceiling. Rule: a request **without a session cookie** from an `ip:` key with a live `locked_until` (a ban) gets `RATE_LIMITED` with `Retry-After` set to the remaining ban (`/healthz` and `/readyz` exempt). A request that carries a session cookie is never gated: whether the cookie is valid is the auth guard's job. A forged cookie therefore buys nothing (the guard answers 401 and the failure adds heat), and a real user on a banned school IP keeps working.
2. **Tarpit delays failures, never successes.** When the `ip:` tier is hot, a failed answer on the credential routes (login, signup, password reset, and any `@Public()` handler that takes a password, code or token; the plan lists them from the controllers) is held `min(2^n, 20)` seconds, `n` = failures from that ip key in the last 15 minutes (in-memory counter). The 20 s ceiling sits under the server's 30 s `requestTimeout`. A student who types the right password is never slowed, even on a hot school IP. Held replies are capped globally by `TARPIT_MAX_HELD`; beyond the cap the failure is answered at once, so the trap cannot exhaust our own sockets.
3. **Events that add heat:** the table above. Failures are reported from the credential routes (`auth.controller.ts` login, the signup and reset controllers), the origin hook, the rate limiters and the auth guard.
4. **Honeypots.** A `HoneypotController` under `/v1`, `@Public()`, plausible names (admin, debug, backup, users export, legacy login, token). Any hit: `security_events` row, ip key to **burning** (15-min ban, doubling to 24 h), and a decoy reply after a delay that carries a freshly minted **honeytoken**. Scanner paths at the web root (`/.env`, `/wp-login.php`) are served by the Next app, not the API; covering them is Cloudflare/WAF work on Domain day.
5. **Honeytokens.** Each decoy is a random `edura_mcp_…` or API-key-shaped string; its hash goes into `canary_tokens` with the ip key it was issued to. MCP and API-key authentication look the hash up in the in-memory set first; a match is a burning hit for the client using it and records who it was issued to. No fake rows in real tenant tables (they would pollute lists, fees and attendance).
6. **Login hardening.** Account cooldown by consecutive failures on `acct:<userId>`: `[0,0,0,1,5,15,60,240]` minutes (`strikes` and `cooldown_until`). While in cooldown, `login()` still verifies the password (timing stays uniform) and then answers `AUTH_INVALID_CREDENTIALS` whatever the password was. Unknown accounts have no `userId`; they keep only the existing `loginIp` and `loginIdentity` limiters. A success, or an administrator's temporary-password reset, clears the strikes. **From PR 2 a trusted device with the right password bypasses the cooldown**, so an attacker cannot lock a victim out of their own phone. The existing per-IP-and-account limiter cannot stop an attacker who rotates IPs on one account; this is what does.

## Layer 2: identity (PR 2)

1. **MFA by role.** Change the `requires_mfa` query in `tenancy.service.ts` `accessFor` to `coalesce(bool_or(r.requires_mfa or not (r.is_system and r.key in ('student','guardian'))), false)`, and only from `MFA_STAFF_ENFORCED_FROM`. A membership is exempt only when every role is Edura's own student or guardian role (custom roles cannot take reserved keys, and the `is_system` test also covers an old custom role that holds one). It is the same query, so no extra round trip and no data migration (avoids the RLS migration trap). Permission routes already refuse an unverified session with `AUTH_MFA_VERIFICATION_REQUIRED`; the "set up MFA" routes (`/auth/mfa/setup`, `/auth/mfa/confirm`) stay reachable. The enforcement date is the grace period for teachers with no authenticator yet. `mfaRequired` sits in the 15 s access cache, so the rule applies within 15 s of the date passing.
2. **Trusted devices.** After a **full** successful sign-in (password, plus code if the account has a factor) the backend sets an HttpOnly `edura_device` cookie (random 256 bit, only the hash stored in `trusted_devices`, 400 days, `Secure` in production, `SameSite=Lax`, path `/`). It outlives logout. The web proxy (`app/[portal]/api/[...path]/route.ts`) already forwards every cookie and every `Set-Cookie`, so web needs no change. Flutter's `SessionCookie` keeps one `name=value` pair and would overwrite the session with the device cookie, so it becomes a small name-keyed cookie jar. Older app builds keep working because the backend sends the device cookie **before** the session cookie (their last-cookie-wins code ends up holding the session); they just never become trusted. The gate never exempts on this cookie; trust is only decided at sign-in, against the table.
3. **Unknown device on a hot account** (guardian, student or anyone): refused with `RATE_LIMITED` until the account cools (decay brings it down in about an hour); known devices still sign in. Otherwise a new device only writes an audit row and a `new_device` event. **No approval screens** in this change (they would need new UI); recovery stays the existing administrator temporary-password flow. `ponytail:` add an approval flow when asked.
4. **Step-up.** `@StepUp()` route marker, read by the access guard after the permission check; `step_up_at` goes into `AuthContext` from the session row `resolve()` already loads. Sign-in and the token rotation after MFA confirm set it. A marked route needs it within 10 minutes, else `AUTH_STEP_UP_REQUIRED` (403, same shape as `AUTH_MFA_VERIFICATION_REQUIRED`). `POST /v1/auth/step-up {password, code?}` (`@SessionOnly()`) re-checks the password, and the code when the account has a factor, then refreshes `step_up_at`. It is limited with `mfaConfirm` (key `su:<userId>`) and failures add `acct:` heat. Marked routes, read from the controllers:
   - `POST /v1/members/:userId/roles`, `DELETE /v1/members/:userId/roles/:roleId`, `POST /v1/roles` (and any role edit route in `roles.controller.ts`)
   - `POST /v1/people/:membershipId/reset-password`
   - `POST/PATCH/DELETE /v1/org/payment-details…` including `/:id/default`
   - `POST /v1/org/institutes/:id/admins`, `DELETE /v1/org/institutes/:id/admins/:userId`, `POST /v1/org/super-admins`, `DELETE /v1/org/super-admins/:userId`
   - `POST /v1/fees/vouchers/delete`

   Not marked: API-key and MCP-key creation (already need the password), `student-tools/bulk` (archive and restore are reversible), exports (decision 3). Clients: on `AUTH_STEP_UP_REQUIRED` ask for the password (and code), call the step-up route, retry the request once. One shared place each: `frontend/web/lib/client.ts` and `frontend/mobile/lib/core/api.dart`, both of which already map error codes to messages.
5. **Shorter sessions for MFA-required roles**, enforced in `resolve()` once the access is known (the role is not known when the session row is made, and it can change on a campus or institute switch): for a `web` session whose membership requires MFA, idle over 60 min (pre-touch `lastSeenAt`) or older than 12 h (sign-in time = `absoluteExpiresAt` minus 24 h, which rotation preserves) revokes the session with a `revoked_reason`. AI app connections (`kind='mcp'`) keep their own limits; others stay at 8 h idle and 24 h absolute.

## Layer 3: inside (PR 3)

1. **User heat.** Events add to `user:<id>`, starting values:

   | Event | points |
   | --- | --- |
   | 403 `AUTHZ_PERMISSION_DENIED` | 1 |
   | 20 or more 404 on distinct ids in a minute | 5, once a minute |
   | `user` or `userWrites` rate-limit refusal (the bulk-read burst) | 3 |
   | export beyond the 2nd in 10 minutes | 10 |
   | role grant, payment-details change, resetting another person's password | 5 |
   | Owner write between 00:00 and 05:00 | 2, at most 10 an hour |

   The local hour uses `institution_settings.timezone` of the session's institute (default `Asia/Karachi`), cached per institute in a `TtlCache`. **Hot:** marked routes need a step-up from the last 60 seconds. **Burning:** all sessions revoked and `acct:<userId>` locked (`locked_until`) for 60 min, doubling on repeat to 24 h; sign-in answers `AUTH_INVALID_CREDENTIALS` as in a cooldown, and the trusted-device bypass does **not** apply to a lock. An Owner or Edura staff can clear the `security_state` row; a screen for that is future work. All in `watch` first.
2. **Exports.** Turn the three plain `<a href>` export links (`students/tools` ×2, `finance/ledger`) into a fetch-and-save helper that handles `AUTH_STEP_UP_REQUIRED`, then mark the routes `@StepUp()`.
3. **Tamper evidence.** The audit log is already append-only for `app_runtime` and `app_platform`; the gap is a compromised DB owner. A daily job writes, per organization, `audit_seals(institution_id, day, row_count, hash)` where `hash = sha256(prev_hash ‖ canonical(day's audit rows))`: rows of that UTC day ordered by `(at, id)`, fixed columns `id, campus_id, actor_user_id, action, entity_type, entity_id, meta, request_id, at`. A day is sealed one hour after it ends so open transactions have committed. Each seal is logged to Axiom (off-box witness). A verify job recomputes the last 30 days against the stored chain and raises a `security.alert` on any mismatch. It reads every organization through `withPlatform(reason)`, so it writes `platform_audit_log`. No triggers, no locks. Same in-process timer pattern as above. `ponytail:` no advisory lock while there is one node.
4. **Events visibility.** Querying `security_events` and Axiom. A portal screen is future frontend work.

## Not in this change

Session-to-device binding (the device cookie is stolen together with the session by malware, and binding would log out older app builds; trusted-device lockout bypass and new-device detection are the real value), passkeys (client ceremony; TOTP exists), proof-of-work, two-person approval (single-Owner organizations would lock themselves out), nonce-based CSP (web server), cloud/server hardening (infrastructure baseline), email/SMS codes and telling an Owner about a lock by mail (no provider), approval screens, an unlock screen, an in-app Flutter MFA enrolment screen (decision 2), root-path scanner honeypots.

## Verification

Tests in the repo's existing style, one file per piece: heat decay and tier caps; the 200-student school morning stays warm and right passwords are never delayed; a forged session cookie does not pass a ban; a private or loopback `req.ip` is never scored; tarpit cap and `TARPIT_MAX_HELD`; cooldown schedule, uniform answer while blocked, trusted-device bypass, no bypass for a lock; honeypot and honeytoken burn the client and name who got the decoy; step-up window and the marked-route list; MFA rule from the enforcement date including a legacy custom role with a reserved key; MFA-role idle and absolute limits; a seal chain that detects an edited audit row. Local run only via `~/.local/bin/edura-dev` (owner rule). No browser sign-in (owner rule): verify by tests, DB and logs.

## Risks

- A kid on a school network hitting a honeypot bans that IP for 15 minutes for cookie-less requests (anyone already signed in is exempt; doubling only on repeat).
- A determined attacker can lock a victim out of **new** devices for up to 4 h by failing their password; known devices still sign in, and an administrator's temporary-password reset clears it.
- Enforcing staff MFA locks teachers out of permission routes until they enrol; hence the enforcement date, the dev-first rollout and a guide note for teachers.
- A false positive on the user heat locks an account for an hour (timed, not permanent: decision 1), and thresholds start in `watch`.
- In-memory heat is lost on restart for entries not yet written; the flush is every 5 s.
- Watch-mode thresholds are guesses until measured.

## PR order

Each PR gets its own implementation plan, written after this spec is approved.

1. Shared core + Layer 1 (+ guide chapter on sign-in limits). Production stays in `SECURITY_MODE=watch` until PR 2 is live.
2. Layer 2 (+ Flutter cookie jar and step-up dialog, web step-up dialog, guide: MFA for teachers and staff, trusted devices, step-up, session lengths).
3. Layer 3 (+ seals, verify job, exports through step-up, `docs/security.md` and `docs/security-audit.md` updated, including the teacher MFA row).
