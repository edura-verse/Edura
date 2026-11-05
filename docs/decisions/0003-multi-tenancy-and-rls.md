# ADR-0003: Pooled multi-tenancy with PostgreSQL Row-Level Security

Status: Proposed · Date: 2026-11-05 · References: OWASP Multi-Tenant Security Cheat Sheet; PostgreSQL 18 docs (Row Security Policies); AWS SaaS tenant isolation whitepaper.

## Context

Many small institutions, cost-sensitive, children's data. Isolation failure is the worst-case incident.

## Decision

Shared database and schema (**pool** model) with `institution_id` on every tenant table, **plus** RLS as a second wall:

- `ENABLE` + `FORCE ROW LEVEL SECURITY`; runtime role is not the owner and has `NOBYPASSRLS` (superusers/`BYPASSRLS`/owners bypass RLS per PostgreSQL docs).
- Tenant context set **per transaction** with `set_config('app.tenant_id', $1, true)`; missing setting yields no rows (fail closed); never session-level because of pooling.
- Tenant id derived from the verified session membership, never from client input.
- Composite FKs `(institution_id, id)` prevent cross-tenant references.
- Platform cross-tenant access only via a separate role and audited `withPlatform(reason)`.
- Table-inventory + cross-tenant tests in CI, run as the runtime role.
- `institutions.data_plane` reserved for routing a tenant to a dedicated database (silo) later.

## Alternatives

- **Schema-per-tenant**: better blast-radius story, but migrations and connection management multiply with tenant count. Rejected for MVP.
- **Database-per-tenant**: strongest isolation, highest cost/ops; reserved for enterprise tenants through `data_plane`.
- **App-layer filtering only**: rejected; one missed `WHERE` leaks data.

## Consequences

Policies reference only the row's own column (simple, indexable; PostgreSQL warns about sub-select policies and leakage through unique/FK checks, so FKs are composite and tenant-scoped). Indexes lead with `institution_id`. Load-test RLS overhead in M2; know the limits (TRUNCATE/REFERENCES not covered by RLS, so privileges are revoked).
