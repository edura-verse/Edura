# cloud.md: Cloud Architecture and Deployment Strategy

Status: **Plan only, nothing is provisioned.** No paid infrastructure will be created, changed or deployed without your explicit approval. Prices verified from official pages on 2026-11-05 are marked **[V]**; everything else is an estimate or unverified and must be re-checked at purchase time. Prices exclude tax and change often.

## 1. Overall cloud architecture

Start small, portable, and cheap, with a clear path to grow without redesign.

```mermaid
flowchart TB
  U[Users] --> CF[Cloudflare: DNS, TLS, CDN, WAF]
  CF --> CADDY
  subgraph VM[Hetzner VM - Docker Compose]
    CADDY[Caddy reverse proxy] --> WEB[web - Next.js]
    CADDY --> ADMIN[platform-admin - Next.js]
    CADDY --> API[api - NestJS]
    WRK[worker - NestJS + pg-boss]
  end
  API --> PG[(Managed PostgreSQL 18 - Neon)]
  WRK --> PG
  API --> R2[(Cloudflare R2 - S3 API)]
  WRK --> EMAIL[Email provider]
  WRK -.later.-> SMS[SMS / WhatsApp]
  API -.later.-> PAY[Payment / billing providers]
  BK[Nightly encrypted dump] --> R2B[(Separate R2 bucket, write-only credentials)]
  PG --> BK
```

Everything above is standard: Docker images, PostgreSQL, S3 API. Only DNS/CDN (Cloudflare) and the managed Postgres host are vendor-specific, and both are swappable.

## 2. Frontend hosting

Next.js apps (`web`, `platform-admin`) run as **standalone Docker containers** on the same VM behind Caddy; static assets are cached by Cloudflare. Rationale: the portals are authenticated dashboards with no SEO need, so server rendering is a convenience, not a requirement; running them ourselves avoids per-seat/usage pricing and lock-in.

Considered and not chosen now: **Vercel**, Hobby is "personal, non-commercial" so Pro is required (**$20/month** plus usage [V]); good DX but costs scale with traffic and ties us to its runtime. **Static SPA on Cloudflare Pages**, cheapest, but loses Next.js routing/i18n conveniences. Revisit when the team grows or traffic is global.

## 3. Backend hosting

`api` and `worker` containers (one image, two commands) on the Hetzner VM. Hetzner CPX (shared vCPU, NVMe) EU prices **[V]**: CPX12 2 GB €11.99, CPX22 4 GB €19.99, CPX32 8 GB €35.99, CPX42 16 GB €69.99, 20 TB traffic included; US locations cost more with 1–5 TB included; Singapore available (e.g. CPX02 €7.99) with less included traffic.

| Option                                  | Verdict                                                                                                                     |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Hetzner VM + Docker Compose + Caddy** | **Recommended for pilot.** Cheapest, simple, portable; you operate the VM (patching, firewall, deploys)                     |
| Fly.io / Railway / Render               | Easier ops, higher unit cost, per-service pricing; fine alternative if you prefer not to manage a VM (pricing not verified) |
| AWS (ECS + RDS + S3 + SES)              | Most scalable and compliant story, highest cost and complexity; not needed for MVP; the container design migrates cleanly   |
| DigitalOcean / other VPS                | Equivalent to Hetzner at somewhat higher price (not verified)                                                               |

Region: EU (Falkenstein/Nuremberg/Helsinki) is cheapest with the largest traffic allowance; expect higher latency to South Asia (estimate 150–250 ms RTT, to be measured). Singapore is closer for Pakistan/Gulf at higher price/lower included traffic; decide after Q5 and a latency test. The app is built to minimise round trips (batched endpoints, cached static assets).

## 4. Database hosting

**Recommended: managed PostgreSQL 18 on Neon (Launch plan)** in the same region as the VM. Neon **[V]**: Launch $0.106/CU-hour, $0.35/GB-month, PITR history up to 7 days, connection pooling included; Scale $0.222/CU-hour and up to 30 days PITR; Free tier is not for production. Reasons: PITR and branching without us running WAL archiving; standard Postgres so RLS works as designed. Must-verify items before committing: RLS + `set_config(..., true)` behaviour through the pooler (we only use transaction-local settings), region availability, cold-start settings (disable scale-to-zero in production), data-residency terms.

Alternative to cut cost later: self-hosted Postgres 18 on a dedicated Hetzner VM with **pgBackRest** or WAL-G to R2. Cheaper but we own backups, patching, failover. Choose only when someone can own that responsibility.

Roles: `app_migrator`, `app_runtime`, `app_platform` (see `database-design.md`). Connections over TLS only; credentials in secrets, never in images.

## 5. Redis infrastructure

**Not in the MVP.** Postgres (pg-boss) provides queue, outbox, schedules; rate limiting at pilot is in-process per node (single app node) plus Cloudflare rules at the edge. Add Redis (self-hosted container, or a managed instance at ~$10–15/month, unverified) only when a trigger fires: (a) more than one API node needs shared rate limits or WebSocket fan-out, (b) a measured hot read path needs caching, (c) job throughput outgrows Postgres-based queueing. All cache keys are tenant-prefixed from day one so the move is mechanical.

## 6. Object storage

**Cloudflare R2** (S3-compatible) **[V]**: $0.015/GB-month, 10 GB/month free, Class A $4.50/M, Class B $0.36/M, **no egress fees**. Layout `tenants/{institution_id}/{domain}/{uuid}`. Private buckets only; downloads via short-lived signed URLs (≤ 5 min) issued after authorisation; user content served from a **separate registrable domain** to isolate it from the app origin. Uploads go to a quarantine prefix, ClamAV-scanned by the worker, then promoted. Adapter targets the S3 API so AWS S3/MinIO/Backblaze can replace R2.

## 7. Email integration

Port `EmailPort`, adapter per provider (Resend, Amazon SES, Postmark, SMTP relay are candidates; price/deliverability to be compared at M4, not verified now). Requirements: SPF, DKIM, DMARC on a dedicated sending subdomain; bounce/complaint webhooks → suppression list; per-tenant sender display name, platform-controlled sending domain; delivery log; rate caps per tenant.

## 8. SMS integration

Port `SmsPort`; provider chosen per market (Twilio, Infobip, Vonage, or a local aggregator). **Pakistan specifics (sources conflict on timelines):** business SMS needs PTA and carrier sender-ID registration (reported 3–5 business days to over 20 business days depending on the source), unregistered sender IDs may be overwritten, promotional SMS is restricted by DNCR and 9 AM–9 PM windows; check with your provider and a local adviser. **Phase 2**, but start registration during M4. WhatsApp Business API is evaluated as an additional channel in Phase 2.

## 9. Payment integrations

Two ports (see `subscription-model.md`): `BillingProvider` (platform → institution) and `FeePaymentProvider` (guardian → institution, institution's own merchant account). **MVP uses no external payment API** (owner decision): institutions and the platform show bank account + Raast/bank QR on vouchers and invoices; payers submit proof; staff verify and record (real, auditable flow, PRD §0). Stripe is **not available for Pakistan-based accounts** per stripe.com/global **[V]**; merchant-of-record options (Paddle, Lemon Squeezy, Polar) require confirmation of payout eligibility. Rules: no card data stored; hosted checkout or tokens only; signed webhooks with replay protection and idempotency.

## 10. Live-class integrations

Phase 2: `VideoPort` with link-based providers first (Google Meet, Zoom, Microsoft Teams: store link, schedule, reminders, attendance import where the provider API allows). Embedded options later: LiveKit (Cloud tiers Build free / Ship from ~$50 / Scale from ~$500 per third-party sources; exact limits unverified) or self-hosted BigBlueButton/Jitsi. No video infrastructure is built in-house.

## 11. Domain and DNS architecture

| Host                         | Purpose                                             |
| ---------------------------- | --------------------------------------------------- |
| `<domain>`                   | Marketing site (separate, static; out of MVP scope) |
| `{slug}.<domain>` (wildcard) | Institution portals (`web`)                         |
| `admin.<domain>`             | `platform-admin` (separate origin and cookie)       |
| `api.<domain>`               | API and WebSocket                                   |
| `<usercontent-domain>`       | Signed file downloads (separate registrable domain) |
| `mail.<domain>`              | Email sending subdomain (SPF/DKIM/DMARC)            |

Tenant slug is a **selector only**; authorisation always uses the session membership. Reserved slugs list (admin, api, www, …). Custom tenant domains (Professional/Enterprise plans) are Phase 2 (e.g. Cloudflare for SaaS custom hostnames; pricing unverified).

## 12. SSL/TLS

Cloudflare edge certificates in "Full (strict)" mode with Cloudflare Origin or Let's Encrypt certificates on Caddy (wildcard via DNS-01). TLS 1.2+ (1.3 preferred), HSTS with preload after stabilisation, automatic renewal with expiry alerting. DB and R2 connections are TLS.

## 13. Secrets management

- Local dev: `.env` (git-ignored) from `.env.example` with fake values only.
- CI: GitHub encrypted secrets and per-environment protection (production requires manual approval).
- Runtime: root-only secret files / Docker secrets on the VM, written by the deploy job; app reads validated env at boot. Rotate DB/provider/session-signing secrets at least quarterly and on staff change; rotation runbook in `infrastructure/runbooks`.
- Graduation path: Infisical/Doppler/cloud secret manager when team or environments grow (not selected yet).
- Application-level encryption keys for sensitive columns are stored outside the database; per-institution provider credentials are stored as references/ciphertext, not plaintext.
- CI secret scanning (gitleaks) and push protection enabled.

## 14. Environment separation

| Environment | Infra                                                                   | Data                                        | Access                |
| ----------- | ----------------------------------------------------------------------- | ------------------------------------------- | --------------------- |
| dev         | Local Docker Compose (Postgres 18, MinIO, Mailpit)                      | Synthetic seeds                             | Developers            |
| staging     | Separate small VM + separate DB (Neon Free/branch) + separate R2 bucket | **Synthetic only, never production copies** | Team                  |
| production  | Prod VM + prod Neon + prod R2                                           | Real                                        | Minimal, MFA, audited |

No shared credentials across environments; distinct domains (`staging.<domain>`).

## 15. Development environment

`docker compose up` brings up Postgres 18 (roles and RLS identical to production), MinIO (S3), Mailpit (email capture), api, worker, web. Tests use Testcontainers and run as `app_runtime`. Cost: $0.

## 16. Staging environment

Mirrors production topology on a smaller VM (e.g. CPX12 €11.99 **[V]**), deploys automatically from `main`, runs smoke and E2E tests, used for restore drills and migration rehearsal. May be stopped when idle (Hetzner bills hourly **[V]**).

## 17. Production environment

Single region, one app VM (CPX22 to start), managed Postgres, R2, Cloudflare in front. Hetzner Cloud firewall allows only Cloudflare IP ranges on 80/443; SSH only through a restricted path (VPN/allow-listed IP). Unattended security updates. Target availability 99.5% at pilot: honest expectation, since a single VM is a single point of failure; the growth step adds a second node.

## 18. CI/CD pipeline (GitHub Actions)

```text
PR:    install (pnpm, frozen lockfile) → lint → typecheck → unit → integration (Testcontainers)
       → tenant-isolation suite → build → dependency audit → secret scan → CodeQL → container build + Trivy
main:  all of the above → build & push images (GHCR, tagged by SHA) → deploy staging → smoke/E2E
prod:  manual approval (protected environment) → run migrations job (expand/contract) → rolling restart → health check → auto-rollback on failure
```

Branch protection: PRs required, status checks required, no direct pushes to `main`. **No push/merge/PR happens without your authorisation.** Deploy mechanism at pilot: SSH from the workflow with a deploy-only key to `docker compose pull && up -d` (Kamal or Coolify are optional later). Rollback: redeploy previous image tag; migrations are forward-compatible (expand/contract) so rollback never needs a down-migration.

## 19. Database backup strategy

| Layer                  | Detail                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Continuous             | Managed PITR: up to 7 days on Neon Launch **[V]** (RPO minutes)                                                                                                                                  |
| Nightly logical backup | `pg_dump` (custom format) encrypted with `age`, uploaded to a **separate R2 bucket** with write-only credentials; retention 35 daily + 12 monthly (configurable)                                 |
| Object storage         | R2 bucket versioning/lifecycle for 30 days (verify feature set at setup)                                                                                                                         |
| Config                 | VM rebuilt from runbook/IaC; compose files and non-secret config in the repo                                                                                                                     |
| Tests                  | Automated weekly restore of the latest dump into an ephemeral database with an integrity + two-tenant check; **quarterly manual drill** including single-tenant restore into a separate database |

## 20. Disaster recovery

Targets at pilot: **RPO ≤ 15 min, RTO ≤ 4 h** (to be proven in the M10 drill, not assumed). Scenarios and responses (VM loss → rebuild + redeploy images; DB corruption/mistake → PITR to new branch, verify, repoint; region outage → restore to alternate region from dump + R2 replica, accept longer RTO; credential compromise → rotation runbook; ransomware/destructive actor → write-only backups, separate credentials). Runbooks live in `infrastructure/runbooks`; communication template and breach-notification procedure included.

## 21. Monitoring and alerting

Uptime checks on `/readyz` for each host (free-tier external monitor), error tracking (Sentry or GlitchTip), OpenTelemetry traces/metrics to a free tier collector. Alerts: 5xx rate, p95 latency, queue depth/age, failed notification deliveries, DB connections/CPU/storage, disk and memory on VM, certificate expiry, backup age and restore-test failure, login-failure spikes, **repeated denied cross-tenant attempts**, subscription webhook failures. Pager via email/push at pilot.

## 22. Centralized logging

`pino` JSON to stdout → Docker log driver → shipper (Vector) → log backend. Candidate backends: Axiom, Grafana Loki/Cloud (free tiers not verified here; compare at M0). Every line carries `request_id`, `tenant_id`, `actor_id`; no passwords/tokens/PII bodies; retention 30–90 days (configurable); audit logs are in the database, not only in logs.

## 23. Scaling strategy

| Trigger                         | Step                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| CPU/memory sustained > 60%      | Vertical: CPX22 → CPX32 → CPX42                                                         |
| Worker affects API latency      | Move `worker` to its own VM                                                             |
| Availability or capacity need   | Second API node behind a load balancer; **add Redis** for rate limits/WebSocket fan-out |
| Report queries slow the primary | Read replica for `reports`                                                              |
| Large/regulated tenant          | Dedicated database or region via `institutions.data_plane` routing                      |
| File traffic                    | Already CDN/R2 with no egress fees                                                      |
| Hot tables                      | Partition `audit_log`, `notification_deliveries`, `attendance_records`                  |
| Team/ops load                   | Move to managed containers (ECS/Fly/Kubernetes) using the same images                   |

## 24. Estimated monthly hosting costs

Estimates only. Hetzner, R2 and Neon unit prices are **[V]**; compute assumptions are mine and must be validated with load tests. Excludes SMS/WhatsApp (usage pass-through), payment-provider fees, VAT, development tooling, legal and pen-test costs.

| Line                          | Pilot (≤5 institutions, ≤5k students)             | Growth (~20–50 institutions, ~25k students)  | Scale (~200+ institutions, ~250k students)                        |
| ----------------------------- | ------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| App compute                   | CPX22 €19.99 + staging CPX12 €11.99 ≈ **$35**     | 2× CPX32 + worker CPX22 + staging ≈ **$130** | Multi-node, load balancer, autoscaled containers ≈ **$600–1,200** |
| PostgreSQL                    | Neon Launch, always-on ~0.25 CU + 10 GB ≈ **$25** | ~2 CU always-on + 100 GB ≈ **$190**          | Dedicated primary + replicas ≈ **$600–1,500**                     |
| Redis                         | —                                                 | ≈ **$10–15**                                 | ≈ **$50–150**                                                     |
| Object storage + backups (R2) | ≈ **$1–3**                                        | ≈ **$10–20**                                 | ≈ **$100–300**                                                    |
| Email                         | $0–20                                             | $20–60                                       | $100–300                                                          |
| Monitoring/logging/errors     | $0 (free tiers)                                   | $0–60                                        | $150–400                                                          |
| Cloudflare                    | $0                                                | $0–25                                        | $25–200+                                                          |
| Domain                        | ~$2                                               | ~$2                                          | ~$5                                                               |
| **Approx. total**             | **$70–120** (incl. margin)                        | **$300–600**                                 | **$1.5k–3.5k**                                                    |

Notes: Neon's own examples show intermittent 1 GB workloads at about $15 and a 100 GB, 3–7 CU high-load workload at about $353 on Launch **[V]**, bounding the database line. Hetzner bills hourly with monthly caps **[V]**. Costs are dominated by the database and, at scale, messaging, which should be priced into plans (`meter.sms`).

## 25. Cloud provider portability

Portable by construction: OCI images, 12-factor env config, plain PostgreSQL (no vendor extensions), S3 API for storage, SMTP/HTTP provider ports, no serverless-proprietary APIs. Exit plans: Neon → any Postgres via `pg_dump`/logical replication; R2 → S3/MinIO via S3 sync; Hetzner → any VM or container platform by redeploying images; Cloudflare → another DNS/CDN with certificate and WAF rule re-creation (documented). A migration drill to a second provider is a growth-stage item.

## 26. Deployment security

Least-privilege deploy key; protected production environment with manual approval; Hetzner firewall restricted to Cloudflare ranges; SSH hardening (keys only, no root login, restricted source), fail2ban/CrowdSec, unattended upgrades; containers run as non-root with read-only filesystems where feasible, dropped capabilities, pinned base images, Trivy scans, SBOM; image provenance/signing (cosign) at growth stage; DB access limited to app roles and network allow-list where the provider supports it; no admin tools exposed publicly; separate credentials per environment; audit of deploys (who/what/when) retained.

## 27. Data retention and deletion

| Data                             | Retention                                                                                                                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application logs                 | 30–90 days, no PII payloads                                                                                                                                                                                                                                                              |
| Audit logs (tenant)              | Default 2 years, configurable by contract; platform audit 3 years                                                                                                                                                                                                                        |
| Operational DB backups           | 35 daily + 12 monthly, encrypted; deleted data ages out of backups within the retention schedule (stated to customers)                                                                                                                                                                   |
| Notification delivery logs       | 12 months                                                                                                                                                                                                                                                                                |
| Student/educational records      | Per institution policy within platform bounds; legal retention duties may apply and are the institution's to set                                                                                                                                                                         |
| Suspended/cancelled tenants      | Retention window (default 90 days, configurable), export available throughout, notices at −30/−7/−1 days; then tenant-scoped hard delete of rows, objects (`tenants/{id}/…`), cache and search entries; deletion certificate recorded; restores from backup re-apply deletion tombstones |
| Individual data-subject deletion | Workflow with approval; anonymise where records must persist                                                                                                                                                                                                                             |
