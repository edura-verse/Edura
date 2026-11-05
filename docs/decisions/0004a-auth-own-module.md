# ADR-0004a: Identity is an in-house thin module (no Better Auth)

Status: Accepted · Date: 2026-11-05 · Closes the library question left open in ADR-0004.

## Decision
Build identity on primitives: argon2id (`@node-rs/argon2`), opaque hashed session tokens, RFC 6238 TOTP implemented with Node `crypto` (about 20 lines, verified against the RFC test vector), AES-256-GCM secret box for MFA secrets, single-use hashed recovery codes.

## Why not Better Auth (1.7)
The requirements are unusual enough that an adapter layer would cost as much as the module: membership-scoped sessions with tenant switching, per-request re-verification of membership and institution status, username login for minors (planned), MFA required by *role* rather than by user, and sessions that must live in our RLS-aware schema. We keep the surface small (about 600 lines including tests) and fully covered by tests.

## Consequences
We own the security of this code: reviewed by tests (session revocation, replay, throttling, uniform errors) and to be covered by the external pen test in M10. Revisit if passkeys/SSO (Phase 2) make a library cheaper than extending ours.

## Not yet built (tracked)
Password change/reset and account recovery, invitations, platform-staff login boundary, session list/device revoke UI, breached-password check.
