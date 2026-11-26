# Organizations: several institutes under one Super Admin

Status: owner asked 2026-11-26 ("apply A, only for the advance plan", then "implement it"). Built, uncommitted, stacked on `feat/play-and-learn` like the pricing-plans work it depends on.

## Decisions (owner, 2026-11-26)

- A new layer **above** campuses: Organization → Institutes → Campuses. Each institute (today's `institutions` row) stays its own tenant and RLS boundary.
- **Approach A:** a Super Admin is a row in `organization_admins` **and** holds the Owner role in every institute of the organization (real membership rows, so every existing permission check, RLS policy and membership foreign key works unchanged).
- **The organization pays once:** one subscription per organization. Plan limits (students, teachers) count every institute together.
- **Enterprise only** ("advance plan" was read as Enterprise): more than one institute needs the `organizations` feature key. A move below Enterprise is refused while the organization has more than one active institute (`PLAN_INSTITUTE_LIMIT`).
- **Creation:** every existing institution became a one-institute organization (same id, its Owners as Super Admins); sign-up creates organization + first institute; a Super Admin adds institutes from the console.
- **Institute Administrator** (`institute_admin`, system role, org-wide inside its institute, MFA required): every permission except the new `billing:manage`. Treated like the Owner for "all campuses" records (`campus_shared_owner_only`, `allCampusesOwnerOnly`, quote reminder). Quotes are still forwarded to Edura and paid by Owners, which are the Super Admins.

## As built

- Migration `0041_m33_organizations.sql`: `organizations`, `organization_admins` (RLS: own organization via `current_org_id()`; platform role full), `institutions.organization_id`, `subscriptions.organization_id` (unique, default `current_org_id()`, policy `org_shared`), `subscription_events` read policy `org_read`, Owner backfill of `billing:manage` (tenant loop, see the RLS trap), Enterprise gets `organizations`. Database functions: `current_org_id()`, `org_headcount()` (SECURITY DEFINER, switches tenant per institute of the caller's organization), `create_institute(...)` (SECURITY DEFINER, checks the caller is a Super Admin), `signup_institution` now creates the organization and Super Admin row, `campus_shared_owner_only` accepts `institute_admin`.
- `TenancyService.createInstitution` (platform/tests) creates the organization and Super Admin row too.
- Billing: `ensure` inserts with `on conflict do nothing` (the second institute reads the organization's row); `headcount()` sums `org_headcount()`; the headcount lock is per organization; `overview().usage.institutes`; the estimate counts every institute's active students; plan change and request withdrawal need `billing:manage`.
- API `backend/src/modules/organizations`: `GET /v1/org`, `PATCH /v1/org`, `POST /v1/org/institutes`, `POST|DELETE /v1/org/institutes/:id/admins[/:userId]`, `POST|DELETE /v1/org/super-admins[/:userId]`. Route gate `billing:manage`; the service also checks `organization_admins` and runs cross-institute work in one transaction by switching `app.tenant_id` only to institutes of the same organization.
- `/v1/auth/me` adds `organization {id, name, superAdmin, institutes}` and `institutes` (the person's own memberships, for the switcher). `sessions.service.ts` is untouched.
- Web: Admin → Organization (`/admin/organization`), institute switcher beside the campus switcher, plan page buttons need `billing:manage`, Enterprise plan card mentions organizations, role label, error messages.
- Tests: `backend/test/organizations.test.ts` (10). Full backend 403/403, web 54/54. The backfill was checked on a throwaway database migrated to 0038 with two schools, then 0039.
- User guide: section 5.7 "Organization: several schools or colleges" (gate `billing:manage`), quick reference row, glossary, plan FAQ. PDF and `manual.ts` not regenerated (owner to confirm).

## Not done (v1)

- No archiving or deleting an institute (`institutions` is not writable by the runtime role; add a SECURITY DEFINER function when needed).
- An Institute Administrator is appointed by email: a new account, or someone already in that institute. A person from another institute of the organization needs a separate email for now.
- No cross-institute reports beyond the per-institute headcounts on the console; no moving students between institutes.
- The internal portal still lists plan requests per institution (the one holding the organization's subscription row).
