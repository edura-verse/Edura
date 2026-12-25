# cloud.md: Environments and Deployment Plan

**Current stage: local development only.** There is no domain, no hosting plan, no cloud account in use, no production payment setup, and none will be created until the owner approves after the application is stable. Nothing in Parts B and C is executed or provisioned; they are plans to evaluate later.

Prices verified from official pages on 2026-11-05 are marked **[V]**; everything else is an estimate or unverified and must be re-checked at purchase time. PKR conversions assume **USD 1 ≈ PKR 280** and **EUR 1 ≈ PKR 325** (assumptions, not quotes; refresh before budgeting). Prices exclude tax.

| Part | Environment | Status |
| ---- | ----------- | ------ |
| A | Local development | **Active, the only environment** |
| B | Future staging | Plan only |
| C | Future production | Plan only |
| D | Cross-cutting plans (costs, CI/CD, backups, monitoring, scaling, procedures) | Plan only |

---

# Part A. Current local development architecture

```text
 your machine
 ├── Next.js dev server        http://localhost:3000    (frontend/web)
 ├── NestJS API (watch mode)   http://localhost:4000    (backend)
 └── PostgreSQL 18             localhost:5432           (Docker container OR embedded dev database)
```

Not needed locally right now: Redis (optional: set `REDIS_URL`, or `docker compose --profile cache up`, to try the shared cache; jobs run on Postgres), object storage and email tools (added to Docker Compose when the documents and notification modules need them: MinIO for S3 emulation, Mailpit to capture email). No domain is needed: tenants will use `<slug>.localhost`, which browsers resolve to loopback.

## Documented commands

```bash
# one-time
corepack enable && pnpm install

# Local setup: write .env with fresh random local passwords and key. .env is git-ignored and
# there is no committed template (owner decision 2026-11-06). Re-running it changes the database
# passwords (pnpm db:dev re-applies them on start) and the encryption key (re-enrol local MFA).
R=$(openssl rand -hex 12); M=$(openssl rand -hex 12); P=$(openssl rand -hex 12); A=$(openssl rand -hex 12)
cat > .env <<EOF
NODE_ENV=development
PORT=4000
HOST=127.0.0.1
TRUSTED_PROXIES=127.0.0.1,::1
DATABASE_SSL=disable
RATE_LIMIT_IP_PER_MINUTE=600
RATE_LIMIT_USER_PER_MINUTE=300
RATE_LIMIT_TENANT_PER_MINUTE=3000
DATABASE_URL=postgres://app_runtime:$R@localhost:5432/edura
MIGRATOR_DATABASE_URL=postgres://app_migrator:$M@localhost:5432/edura
PLATFORM_DATABASE_URL=postgres://app_platform:$P@localhost:5432/edura
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
SESSION_COOKIE_NAME=edura_session
WEB_ORIGINS=http://localhost:3000
API_ORIGIN=http://localhost:4000
# AI provider behind Rahbar and the AI tools (Google Gemini, free tier). Off until AI_PROVIDER=gemini
# and a key are set. The key is a secret: backend .env only, never in the web app, a commit or a chat.
AI_PROVIDER=off
GEMINI_API_KEY=
# Optional: the models in the order they are tried, "id, id@perMinute/perDay". Empty = every free-tier model.
AI_MODELS=
AI_DAILY_BUDGET_USD=1
AI_MONTHLY_BUDGET_USD=10
# os-s5: public enquiry form bot check (Cloudflare Turnstile). Both or neither. Empty = the form relies on
# its hidden field and per-address rate limit only. The secret is backend .env only, never in the web app.
TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=
# Docker Compose only (Option 2)
POSTGRES_PASSWORD=$A
RUNTIME_PASSWORD=$R
MIGRATOR_PASSWORD=$M
PLATFORM_PASSWORD=$P
EOF

# Option 1: no Docker (embedded PostgreSQL 18, data kept in ./.pgdata)
pnpm db:dev                   # starts the database, creates roles, applies migrations (leave running)
pnpm db:seed                  # two synthetic institutions for local login (new terminal)
pnpm dev:api                  # API with auto-reload on :4000
pnpm dev:web                  # web on :3000

# Option 2: Docker Compose (postgres:18 + migrations + API)
docker compose up --build

# validation
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

Tests start their own throw-away embedded PostgreSQL 18, so no setup is needed to run `pnpm test`. In CI a `postgres:18` service container is used instead.

Local rules: development data is synthetic only (never real students); `.env` is git-ignored and generated per machine (above); its credentials are random and meaningless outside your machine; nothing in the local setup talks to a paid or external service unless you switch the AI provider on (`AI_PROVIDER=bedrock`), which sends Rahbar questions to Amazon Bedrock and is billed to the AWS account that owns the key.

---

# Part B. Future staging architecture (plan only)

Purpose: rehearse deployments, migrations and restores before production, with **synthetic data only**.

| Aspect | Plan |
| ------ | ---- |
| Compute | One small VM running the same container images as production (for example Hetzner CPX12 €11.99 ≈ PKR 3,900/month **[V]**; billed hourly, can be stopped when idle) |
| Database | Separate small managed PostgreSQL 18 instance or branch (free/low tier acceptable); never a copy of production data |
| Storage | Separate object-storage bucket |
| Domain | A staging subdomain of whatever domain is later approved; not needed now |
| Deploy | Automatic from `main` after CI passes, once a pipeline is approved |
| Use | Smoke and end-to-end tests, migration rehearsal, restore drills, pilot demos |
| Approval | Provisioning requires the owner's explicit approval |

---

# Part C. Future production architecture (plan only)

```mermaid
flowchart TB
  U[Users] --> CF[CDN / DNS / WAF]
  CF --> PX[Reverse proxy with TLS]
  subgraph VM[Application VM - containers]
    PX --> WEB[web - Next.js]
    PX --> ADMIN[platform-admin - Next.js]
    PX --> API[api - NestJS]
    WRK[worker - NestJS + pg-boss]
  end
  API --> PG[(Managed PostgreSQL 18)]
  WRK --> PG
  API --> OBJ[(Object storage, S3 API)]
  WRK --> EMAIL[Email provider]
  BK[Nightly encrypted dump] --> OBJ2[(Separate backup bucket)]
  PG --> BK
```

Everything above is standard (OCI images, PostgreSQL, S3 API), so providers can be swapped.

| Concern | Recommended (to be validated) | Alternatives |
| ------- | ----------------------------- | ------------ |
| App hosting | Hetzner VM + Docker Compose. EU CPX22 €19.99 ≈ PKR 6,500/month, CPX32 €35.99 ≈ PKR 11,700, CPX42 €69.99 ≈ PKR 22,700, 20 TB traffic included **[V]**; US prices higher, Singapore available with less included traffic **[V]** | Fly.io, Railway, Render (easier ops, higher unit cost, not verified); AWS ECS (best scale and compliance story, highest cost and complexity); DigitalOcean or another VPS |
| Frontend | Next.js containers on the same VM; static assets cached by the CDN | Vercel Pro $20/seat/month plus usage ≈ PKR 5,600 **[V]** (Hobby is non-commercial **[V]**); static SPA on a CDN host |
| Database | Managed PostgreSQL 18, for example Neon Launch ($0.106/CU-hour, $0.35/GB-month, PITR up to 7 days) **[V]**; verify region, pooler behaviour with row-level security (we use only transaction-local settings), and disable scale-to-zero | Self-hosted PostgreSQL with pgBackRest or WAL-G (cheapest, you own backups and failover); other managed Postgres hosts |
| Redis | Optional: the API shares its read caches through it when `REDIS_URL` is set and falls back to in-process caches when it is not or when Redis is down. Postgres-backed jobs and in-process rate limits are unchanged; add the container when a second API node (blue/green overlap counts) or a measured cache need requires it | Self-hosted container, or managed Redis (~PKR 3,000–4,500/month, unverified) |
| Object storage | Cloudflare R2 (S3 API): $0.015/GB-month ≈ PKR 4.2, 10 GB free, no egress fees **[V]** | AWS S3, Backblaze B2, MinIO on a VM |
| Email | Provider chosen at the notifications milestone (Resend, Amazon SES, Postmark are candidates); price and deliverability not verified | SMTP relay |
| SMS / WhatsApp | Phase 2; Pakistan needs PTA and carrier sender-ID registration with widely varying timelines (3–5 days to over 20 business days depending on the source) | Local aggregators |
| Payments | **Deferred.** No QR, provider or credentials now. See ADR-0005 | |
| Live classes | Phase 2: Meet/Zoom/Teams links first; LiveKit or BigBlueButton later | |

## Domain, DNS and TLS (requirements, nothing purchased)

A domain will be needed only for staging and production. When approved: apex for marketing; `*.` wildcard for institution portals; `admin.` for the platform-admin app on its own origin and cookie; `api.`; a separate registrable domain for user-uploaded file downloads; an email-sending subdomain with SPF, DKIM and DMARC. Reserved tenant slugs (admin, api, www, …). TLS 1.2+ (1.3 preferred) via CDN edge certificates plus origin certificates (wildcard via DNS-01), HSTS, automatic renewal with expiry alerts. Custom tenant domains are Phase 2.

## Production environment rules

Single region and one app VM at first; cloud firewall allows only CDN ranges on 80/443; SSH restricted; unattended security updates; separate credentials per environment; target availability 99.5% at pilot (a single VM is a single point of failure, stated honestly), 99.9% after a second node is added.

---

# Part D. Cross-cutting plans (all future)

## D1. Estimated monthly hosting cost (PKR)

Estimates for production-like setups; compute assumptions are mine and must be validated by load tests. Excludes SMS/WhatsApp (usage pass-through), payment-provider fees, tax and development tooling.

| Line | Pilot (≤ 5 institutions, ≤ 5k students) | Growth (~20–50 institutions, ~25k students) | Scale (~200+ institutions, ~250k students) |
| ---- | --------------------------------------- | ------------------------------------------- | ------------------------------------------ |
| App compute (prod + staging) | ≈ PKR 10,000 | ≈ PKR 36,000 | ≈ PKR 170,000–340,000 |
| PostgreSQL | ≈ PKR 7,000 | ≈ PKR 53,000 | ≈ PKR 170,000–420,000 |
| Redis | optional | ≈ PKR 3,000–4,500 | ≈ PKR 14,000–42,000 |
| Object storage and backups | ≈ PKR 300–900 | ≈ PKR 3,000–5,500 | ≈ PKR 28,000–84,000 |
| Email | PKR 0–5,600 | PKR 5,600–17,000 | PKR 28,000–84,000 |
| Monitoring and logging | PKR 0 (free tiers) | PKR 0–17,000 | PKR 42,000–112,000 |
| CDN/WAF | PKR 0 | PKR 0–7,000 | PKR 7,000–56,000+ |
| Domain | ≈ PKR 600/year-equivalent | same | same |
| **Approx. total (line sums plus contingency)** | **≈ PKR 20,000–35,000** | **≈ PKR 100,000–170,000** | **≈ PKR 460,000–1,140,000** |

**Business reality check (not a recommendation, for your decision):** at PKR 30 per student per month, infrastructure alone needs roughly **700–1,200 students** to cover the pilot setup, **3,300–5,700** for growth, and **15,000–38,000** for scale. PKR 30 is about USD 0.11; vendor-authored pages we found quote US school software at roughly USD 2–15 per student per month (indicative only). Hosting stays cheap while there are few institutions, but the price point leaves little margin for SMS, support, and a pen test; revisit pricing once you know real costs from pilot institutions. Pricing itself is configurable (subscription-model.md §2).

## D2. CI/CD (pipeline exists; deployment stages do not)

Today `.github/workflows/ci.yml` runs on pull requests and pushes to `main`: install, lint, typecheck, migration-drift check, tests against a `postgres:18` service, build, and a production dependency audit. It deploys nothing and holds no secrets.

When deployment is approved (not before):

```text
PR:    all CI checks
main:  CI → build and push images (tag = commit SHA) → deploy to staging → smoke/E2E tests
prod:  manual approval in a protected environment → run migrations (expand/contract) → rolling restart → health check → automatic rollback on failure
```

Branch protection and required reviews are the owner's call; **no change reaches `main` without the owner's approval of the merge.** Production never deploys automatically.

## D3. Secrets management

Local: `.env` (git-ignored), fake values. Future CI: repository/environment secrets with manual approval on the production environment. Future runtime: root-only secret files or Docker secrets written by the deploy job; rotate quarterly and on staff change; secret scanning and push protection enabled; a managed secret store when team size warrants. No production payment credentials exist or are requested.

## D4. Database backups and disaster recovery

| Layer | Plan |
| ----- | ---- |
| Continuous | Managed point-in-time restore (up to 7 days on the Neon tier above **[V]**) |
| Nightly | Encrypted logical dump to a separate bucket with write-only credentials; 35 daily + 12 monthly |
| Objects | Bucket versioning or lifecycle for 30 days (verify feature set) |
| Drills | Weekly automated restore into a throw-away database; quarterly manual drill including single-tenant restore into a separate database |

Targets, to be proven by drills rather than assumed: RPO ≤ 15 minutes, RTO ≤ 4 hours. Scenarios: VM loss (rebuild and redeploy images), bad migration or human error (point-in-time restore to a new database, verify, repoint), region outage (restore elsewhere, longer RTO), credential compromise (rotation runbook), destructive actor (write-only backups, separate credentials).

## D5. Monitoring, alerting and logging

Uptime checks on `/readyz`, error tracking (Sentry or GlitchTip), OpenTelemetry metrics and traces to a free-tier backend. Alerts: 5xx rate, p95 latency, queue depth and age, failed notification deliveries, DB connections and storage, VM disk and memory, certificate expiry, backup age and restore-test failure, login-failure spikes, repeated denied cross-tenant attempts, billing-run failures. Logs: JSON via pino to stdout, shipped to a hosted or self-hosted backend (candidates Axiom, Grafana Loki; free tiers unverified), each line with request, tenant and actor ids and no secrets or PII bodies; 30–90 day retention; audit logs live in the database.

## D6. Scaling strategy

| Trigger | Step |
| ------- | ---- |
| CPU or memory sustained > 60% | Vertical: next VM size |
| Worker affects API latency | Move the worker to its own VM |
| Availability or capacity need | Second API node behind a load balancer; set `REDIS_URL` so the API processes share their caches (shared rate limits and WebSocket fan-out still need Redis work) |
| Reports slow the primary | Read replica |
| Large or regulated tenant | Dedicated database via `institutions.data_plane` |
| Hot tables | Partition `audit_log`, `notification_deliveries`, `attendance_records` |
| Operational load | Managed containers using the same images |

## D7. Deployment and rollback procedures (to be written and rehearsed in staging before any production use)

1. **Deploy:** staging first; run the migration job; start new containers; health-check `/readyz`; shift traffic; keep the previous image tag.
2. **Rollback:** redeploy the previous image tag. Migrations are expand/contract, so rollback never needs a down-migration.
3. **Data mistakes:** point-in-time restore into a new database, verify, then repoint (never overwrite live data).
4. **Rehearsal:** each runbook is executed in staging with a recorded result before being trusted.

## D8. Portability and deployment security

Portable by construction: OCI images, 12-factor configuration, plain PostgreSQL without vendor extensions, S3 API, SMTP/HTTP provider ports. Exit paths: Postgres via dump or logical replication; objects via S3 sync; compute by redeploying images; CDN/DNS by recreating rules. Security: least-privilege deploy key, protected production environment, firewall limited to CDN ranges, SSH hardening, non-root read-only containers with pinned base images, image scanning and SBOM, signed images at the growth stage, no admin tools exposed publicly, deploy audit trail.

## D9. Data retention and deletion

| Data | Retention |
| ---- | --------- |
| Application logs | 30–90 days, no PII payloads |
| Audit logs (tenant) | Default 2 years, configurable; platform audit 3 years |
| Operational DB backups | 35 daily + 12 monthly, encrypted; deleted data ages out within this schedule (stated to customers) |
| Notification delivery logs | 12 months |
| Student and educational records | Per institution policy within platform bounds |
| Suspended or cancelled tenants | Default 90-day window with export, notices at −30/−7/−1 days, then audited tenant-scoped hard delete of rows, objects and cache entries; restores re-apply deletion tombstones |
| Individual data-subject deletion | Approval workflow; anonymise where records must persist |

---

## What this document does NOT authorise

Buying or registering a domain, buying or starting any hosting or cloud service, configuring DNS, creating cloud accounts, deploying publicly or automatically, configuring production payment credentials, generating or placing any payment QR code, or choosing a payment provider or bank.
