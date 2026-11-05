# ADR-0004: Opaque server-side sessions and RBAC with scope predicates

Status: Proposed · Date: 2026-11-05

## Decision

- **Sessions**: opaque random tokens in `__Host-` HttpOnly cookies; only hashes stored; revocable instantly; idle + absolute timeouts; rotated on privilege change. No JWTs for browser sessions.
- **Separate platform boundary**: `platform_staff` table, `admin.<domain>` origin, own cookie, mandatory MFA.
- **MFA**: TOTP + recovery codes; mandatory for platform staff and institution admin/finance roles.
- **Authorization**: tenant membership → entitlement → permission (code-owned catalog, tenant-owned roles) → scope/relationship predicate (teacher allocation, student self, guardian link) → field-level → time/policy gates. Deny by default; boot check requires every route to declare a permission.
- **Library question** (own module vs Better Auth) is closed by an M0 spike with written criteria (security.md §1) and recorded as ADR-0004a.

## Alternatives

- JWT access tokens: harder revocation, larger leak window; rejected for browser clients (a short-lived token may be used for future mobile/API clients).
- Hosted identity (Clerk/Auth0/WorkOS): fast, but per-MAU cost with many student accounts, minors without emails, and data-residency/vendor concerns.
- ABAC/Zanzibar-style engine (OpenFGA, Cerbos): powerful, extra service; our relationship rules are few and local. Revisit if rules multiply.
- CASL: reasonable; we start with a small in-house `can()` to avoid a dependency.

## Consequences

One DB lookup per request (cacheable ≤ 60 s for membership/institution status). Minors' accounts need username login and admin/guardian recovery paths.
