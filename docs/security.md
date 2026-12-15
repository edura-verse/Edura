# Security, Authentication, Authorization and Privacy

Implementation status and the latest review are in `security-audit.md`; error format in `api-errors.md`.

Status: **Draft for review.** This document states design intent. Nothing here is a claim of legal compliance; applicable regimes must be assessed by qualified counsel per target market. Target verification standard: OWASP ASVS Level 2 and OWASP API Security Top 10.

## 1. Identity and authentication

| Topic                    | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passwords                | argon2id (e.g. `@node-rs/argon2`), per-hash salt, parameters tuned to ~250 ms on production hardware, rehash on login when parameters change. Minimum 10 chars, check against a breached-password list (k-anonymity API or local list), no composition rules.                                                                                                                                                                                                               |
| Sessions                 | Opaque 256-bit random token in `HttpOnly; Secure; SameSite=Lax` cookie (`__Host-` prefix); only a SHA-256 hash is stored in `sessions`. Idle timeout (default 8 h web, configurable per institution within bounds), absolute timeout (default 30 days "remember me" / 24 h otherwise). Rotated on login, MFA step-up and privilege change. **Server-side revocable**: "log out everywhere", admin revoke, automatic revoke on password change/reset and membership removal. |
| Why not JWT for sessions | Instant revocation is a requirement (children's data, staff offboarding). A lookup per request is cheap at this scale.                                                                                                                                                                                                                                                                                                                                                      |
| MFA                      | TOTP + single-use recovery codes. **Mandatory** for platform staff and institution admins/finance roles, and for every staff role including teachers from `MFA_STAFF_ENFORCED_FROM` (security spec 2026-12-15, Layer 2); opt-in for students and guardians; not required for minors. MFA-required roles: web session ends after 60 min idle or 12 h. Risky actions need the password again within 10 min (step-up). Passkeys (WebAuthn) in Phase 2.                                                                                                                                                                                                                                                              |
| Account recovery         | Email-verified single-use token (15 min, hashed at rest). Accounts without email (young students): reset by institution admin or linked guardian with an audited action. Recovery never bypasses MFA for privileged roles (recovery codes or admin-of-platform process).                                                                                                                                                                                                    |
| Minors                   | Institution-managed accounts with username login scoped to the institution (`login_identifiers`), no email required, guardian-controlled optional email.                                                                                                                                                                                                                                                                                                                    |
| Brute force              | Rate limits per IP + identifier; exponential backoff; no user enumeration (uniform responses/timing); alert on spikes.                                                                                                                                                                                                                                                                                                                                                      |
| CSRF/CORS                | SameSite cookies + Origin/Fetch-Metadata check on state-changing requests + custom header; CORS allow-list of own origins only.                                                                                                                                                                                                                                                                                                                                             |
| Headers                  | HSTS, strict CSP (nonce-based), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame-ancestors none (embedding only for approved video providers via allow-list).                                                                                                                                                                                                                                                                                       |
| Third-party scripts      | None on authenticated portals (no ad/analytics trackers on student or parent pages).                                                                                                                                                                                                                                                                                                                                                                                        |
| Library choice           | Identity is a thin module over vetted primitives. A **timeboxed spike in M0** compares writing it ourselves vs. adopting Better Auth against: opaque revocable sessions, custom membership model, username-login for minors, TOTP, audit hooks, upgrade risk. Outcome recorded in an ADR before M1.                                                                                                                                                                         |

## 2. Authorization model

Deny by default. Evaluation order for every request:

1. **Authenticated session** valid, not revoked.
2. **Tenant membership**: active membership in the session's institution; institution status permits the action (e.g. `suspended` = read-only/no access per policy).
3. **Entitlement** (if the route consumes a plan feature/limit).
4. **Permission**: the user's roles (within campus scope) contain the route's permission key (`resource:action`).
5. **Scope / relationship predicate** for the specific record:
   - Teacher → only offerings/sections they are allocated to (`offering_staff`, homeroom).
   - Student → only themselves.
   - Guardian → only students linked in `student_guardians` with the relevant flag (`can_view_academics`, `receives_financial`).
   - Campus-scoped roles → only their campus.
6. **Field-level** filtering (e.g. discipline notes hidden from students; medical data only to roles with `students:medical:read`).
7. **Time/policy gates** (communication windows, attendance correction windows, exam windows) evaluated server-side with the server clock.

Implementation: a central `authz` service in `backend/src/platform/authz` exposing `can(actor, permission, resource?)`; controllers declare `@RequirePermission`, a boot-time check refuses to start if any route lacks it. Roles are tenant data (institutions can create custom roles from the permission catalog); permissions are a code-owned catalog.

### Roles (system defaults, seeded per institution)

| Role                 | Typical permissions (summary)                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Institution Owner    | Everything incl. billing, role management, data export/deletion                                                                     |
| Institution Admin    | Academic structure, people, admissions, announcements, reports; no billing unless granted                                           |
| Campus Admin         | Same as Admin, limited to campus scope                                                                                              |
| Registrar            | Admissions, enrolment, promotions, transfers, documents                                                                             |
| Finance Officer      | Fee structures, vouchers, payments, refunds, financial reports                                                                      |
| Teacher              | Own offerings: attendance, assignments, assessments, grading (draft), materials, messaging per policy                               |
| Exam Controller      | Approve/publish results, rechecks, transcripts                                                                                      |
| Staff (non-teaching) | Per-assigned permissions (e.g. librarian later)                                                                                     |
| Student              | Own timetable, courses, assignments, attempts, published results, own attendance (read-only)                                        |
| Guardian             | Linked children only: attendance, published results, assignments, timetable, vouchers/payments, announcements, messaging per policy |

### Platform boundary

- `platform_staff` is a **separate table, separate login origin (`admin.<domain>`), separate cookie, separate session store rows**, mandatory MFA, optional IP allow-list.
- Platform roles: Owner, Billing, Support, Security (read audit), Engineer (health). Platform sessions never carry a tenant membership.
- Cross-tenant data access only through `withPlatform(reason)`; every call writes `platform_audit_log`. Support "view as tenant" requires an institution-consented, time-boxed, read-only `support_access_grant` (Phase 2); until then support works from metadata, not student records.

## 3. Tenant isolation

Specified in `architecture.md` §5 and `database-design.md` §1. Summary of enforcement layers: verified session → membership check → app-layer scoped repositories → RLS (`FORCE`, non-owner, `NOBYPASSRLS`, fail-closed) → composite tenant FKs → tenant-prefixed cache/object/job keys → tenant-isolation test suite and table inventory test in CI.

## 4. Data protection

- **In transit**: TLS 1.2+ (1.3 preferred) everywhere including DB and object storage connections; HSTS.
- **At rest**: provider-level disk/database encryption; application-level envelope encryption for high-risk fields (national ID, medical, discipline notes, provider credentials). Keys outside the database (secret store / KMS), rotation procedure documented.
- **Secrets**: never in the repo or images; injected at deploy; per-environment; scanned by CI; provider credentials per institution stored as references to the secret store.
- **File uploads**: size/type allow-list by magic bytes (not extension), random storage names, `Content-Disposition: attachment` for non-previewable types, no HTML/SVG served from the app origin (separate download origin), async antivirus scan (ClamAV) with `quarantined` state (files unavailable until `clean`), image re-encoding for avatars, per-plan storage quota.
- **Backups**: encrypted, off-site, restore-tested; restore of a single tenant goes into a separate database and is re-filtered (OWASP multi-tenant guidance).
- **Logging**: structured, tenant/request/actor ids, no passwords/tokens/PII bodies; audit log is append-only, and sealed daily per organization in a sha256 hash chain (`audit_seals`, logged to Axiom) that is re-verified over the last 30 days.
- **Dependencies**: lockfile, `pnpm audit`/OSV in CI, Dependabot, minimal dependency policy (every new dependency justified in the PR).

## 5. Privacy for children and guardians

- **Data minimisation**: collect only fields the institution enables; optional fields default off.
- **Guardian linkage** is explicit and institution-verified; a guardian sees nothing without a `student_guardians` row; separated-parent cases supported through per-link flags (`has_custody`, `can_view_academics`, `can_pickup`).
- **Consent records** (`guardian_consents`): purpose, version, timestamp, evidence; required for SMS/WhatsApp, photos, optional processing. Revocation is honoured by the notification engine immediately.
- **Age-appropriate access**: date of birth drives defaults (e.g. messaging with staff off for young students, restricted profile visibility, no public listing). Institutions can tighten but not weaken platform minimums.
- **Data subject workflows**: export (machine-readable bundle per student/guardian/staff), correction requests, deletion/anonymisation after retention rules (educational records may have legal retention duties; deletion is a workflow with approvals and audit, not a button).
- **Retention**: configurable per institution within platform bounds; subscription expiry never deletes data silently (see `subscription-model.md`).
- **AI features** (Phase 3): off by default, per-institution opt-in, no vendor training on tenant data (contractual + API setting), PII minimised in prompts, outputs are drafts and **grades/results are never published without human approval**.
- **Regimes to assess before each market launch** (not legal advice): GDPR/UK GDPR (EU/UK learners), FERPA and COPPA (US), UAE PDPL, Saudi PDPL. For Pakistan, sources reviewed in this session indicate the Personal Data Protection Bill had not been enacted as of mid-2026 (status to be re-checked with counsel); PECA 2016 applies to cyber offences. Cross-border transfer constraints (data residency) may influence hosting region per tenant, which the `data_plane` design allows.

## 6. Top threats and controls

| #   | Threat                                                       | Controls                                                                                                                                 |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Cross-tenant data access (IDOR, bad query, forged tenant id) | Server-derived tenant, RLS, composite FKs, isolation tests, audit/alert on denied cross-tenant attempts                                  |
| 2   | Guardian sees unlinked child / separated-parent violation    | Relationship predicate, per-link flags, tests                                                                                            |
| 3   | Account takeover (credential stuffing, phishing)             | Rate limits, breached-password check, MFA for privileged, session revocation, anomaly alerts                                             |
| 4   | Privilege escalation via custom roles                        | Permission catalog, role-edit requires `roles:manage`, can't grant permissions you don't hold, audited                                   |
| 5   | Malicious upload (malware, stored XSS)                       | Upload controls above, separate download origin, CSP                                                                                     |
| 6   | Grade or result tampering                                    | Append-only history, approval state machine, audit, DB CHECKs                                                                            |
| 7   | Messaging abuse / grooming risk                              | Server-enforced communication windows, allowed role pairs, report/block, moderation queue, retained history, guardian visibility options |
| 8   | Payment fraud / replay                                       | Idempotency keys, signed webhooks with replay protection, allocation invariants, no card data stored (hosted checkout/tokens only)       |
| 9   | Insider (platform staff) misuse                              | Separate boundary, MFA, `withPlatform` audit, consent-based support access                                                               |
| 10  | Noisy neighbour / DoS                                        | Per-tenant rate limits and queue caps, upload quotas, timeouts, WAF                                                                      |

## 7. Security process

PR checklist (authz declared, tenant tests added, no new PII in logs), secret scanning, SAST (CodeQL), dependency audit, container scan (Trivy), quarterly access review, incident response runbook and breach-notification procedure in `infrastructure/runbooks` (Stage 3), annual third-party penetration test before general availability (budget item, see roadmap).
