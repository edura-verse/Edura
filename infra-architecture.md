# infra-architecture.md: Infrastructure Source of Truth (Google Cloud Free Tier + Cloudflare Free)

> **Google Cloud dropped (owner decision, 2026-11-07).** The compute, database and networking parts of
> this plan (§5, §8, §10, §11, §18 and the GCP rows elsewhere) are void; the owner is opening an
> **AWS** account and the plan will be rewritten for AWS + Cloudflare. Still valid: the Cloudflare
> design (§7) and the Terraform-on-GitHub approach. **Provisioned so far (Cloudflare only):** R2
> buckets `edura-tfstate` (Terraform state), `edura-files` and `edura-backups` (location APAC),
> managed by `infra/cloudflare` and `.github/workflows/cloudflare.yml`. In the Google project only the
> free IAM and Resource Manager APIs were enabled; nothing billable was created there.

| | |
| --- | --- |
| **Status** | Architecture plan only. **Nothing is provisioned, purchased, deployed or configured.** No Terraform exists yet. |
| **Written / facts verified** | 2026-11-07. **[V]** = from an official page (Google's Free Program page as supplied by the owner, last updated 2026-10-27, or a page read on 2026-11-06/07); **[U]** = unverified, estimate or secondary source: re-check before relying on it. |
| **Supersedes** | The Oracle Always Free plan and, before it, the paid Hetzner plan. Owner decision 2026-11-07: **Google Cloud (GCP) + Cloudflare**. Use the GCP Free Trial and Free Tier for the first 3 months without exhausting the $300 credit, then move to a Paid billing account. Hetzner stays the documented exit path (§20). |
| **Scope** | Edura (this monorepo): NestJS API, Next.js web, PostgreSQL 18, pg-boss jobs, uploaded files, backups. Market: Pakistan. Solo developer. |
| **Relationship to other docs** | Extends `cloud.md` Parts B–D and ADR-0006. Differences are listed in §21.3; those documents are **not** edited by this one. |
| **Rule** | Local development is still the only active environment. Creating any account, project, DNS record or bucket needs the owner's explicit approval. |
| **Update rule** | Consult this file first for any hosting, deployment, Terraform, Kubernetes, networking or scaling question. Update it in the same change whenever a decision changes. |

Currency: USD 1 ≈ PKR 280. Google may change Free Tier limits with 30 days' notice **[V]**: re-read the official page before every capacity decision.

---

## 1. Executive Summary

Run Edura on **Cloudflare Free at the edge** (DNS, CDN, WAF, DDoS, TLS, R2 object storage) in front of **Google Cloud Run** for the web app and API, with **self-hosted PostgreSQL 18 on the free e2-micro Compute Engine VM**, all in **us-central1**, the region where Google's free compute and storage apply. Encrypted backups go to **Cloudflare R2**, a different vendor, with a second copy in Cloud Storage. Describe everything with Terraform; deploy from GitHub Actions without stored keys.

**The 90-day credit goal, in numbers:**

| | Amount |
| --- | --- |
| Credit and window **[V]** | $300 for 90 days |
| Planned spend, Stage 1 | ≈ $3–5 a month, ≈ $9–15 over 90 days (3–5% of the credit) **[U]** |
| Allowed envelope with optional extras | ≤ $35 a month, ≤ $105 over 90 days (35%) |
| Alerts | Monthly budget $25 (alerts at 20, 50, 90, 100% and forecast); trial-window budget alerts at $50 and $100 |
| Automatic stop | Billing is detached from the project at **$200 cumulative** (67%), so the credit can never run out and trigger account closure |
| Day 75 | Upgrade to a Paid billing account. Remaining credit stays usable until day 90 and nothing stops **[V]** |

Key points:

- **Free compute is tiny.** It is one e2-micro VM, 30 GB of standard disk and 1 GB of outbound traffic a month, only in us-west1, us-central1 or us-east1 **[V]**. That runs PostgreSQL for a pilot, not the whole stack. The web app and API go on **Cloud Run**, whose free tier covers 2 million requests, 180,000 vCPU-seconds and 360,000 GiB-seconds a month **[V]**.
- **Cloudflare carries the bytes.** Static assets are served from Cloudflare's cache, and files go straight between browsers and R2, which has no egress fees **[V]**. Google's outbound traffic stays small.
- **US region means latency from Pakistan.** Every API call crosses to Iowa, roughly 250 ms round trip **[U]**. It is acceptable for a pilot and must be measured. After the trial, on a Paid account, the stack can move to Doha, Dammam, Mumbai or Delhi (§19, Stage 3).
- **Do not use the 30-day Cloud SQL or AlloyDB trials for real data.** They end after 30 days and continue at paid rates; migrating data out mid-pilot is risky. PostgreSQL stays self-hosted until the owner chooses managed PostgreSQL on the Paid account.
- **Cloud Run already scales.** Kubernetes (GKE) is not part of this plan unless several independent services appear (§9).

## 2. Infrastructure Objectives

| # | Objective | How it is measured |
| - | --------- | ------------------ |
| 1 | **Never exhaust the $300 credit in the 90-day trial** | Planned ≤ 5%, envelope ≤ 35%, automatic stop at 67% (§18) |
| 2 | Free Tier first: anything outside it needs a reason and a cost line in §18 | Billing report reviewed weekly during the trial |
| 3 | Reproducible: any environment rebuilt from git | Terraform + Ansible + CI; restore drill rebuilds the database VM |
| 4 | Secure by default from the first deploy | §14 controls exist at Stage 1 |
| 5 | Survive losing the Google account | Backups on R2; Hetzner rebuild rehearsed once before real data (§20) |
| 6 | Recoverable: RPO ≤ 15 min, RTO ≤ 4 h (to be proven by drills) | §17 |
| 7 | Operable by one person | Managed Cloud Run, few moving parts, actionable alerts |

Non-objectives for now: multi-region, 99.99% availability, Kubernetes, managed-everything.

## 3. Technology Stack

| Layer | Choice | Free allowance **[V]** unless marked | Notes |
| ----- | ------ | ------------------------------------ | ----- |
| DNS, CDN, TLS, WAF, DDoS | Cloudflare **Free** | Free | Pro $20–25/mo **[V, 2026-11-06]** only if needed |
| Files, primary backups | Cloudflare **R2** | 10 GB-month, 1 M Class A, 10 M Class B, free egress **[V, 2026-11-06]** | Off Google |
| Uptime check, edge helpers | Cloudflare Workers | 100,000 requests/day **[V, 2026-11-06]** | Runs outside Google |
| Admin and staging access | Cloudflare Access (Zero Trust) | 50 users **[U]** | |
| Web + API | **Cloud Run** service, us-central1, request-based billing; web container + API sidecar | 2 M requests, 180,000 vCPU-s, 360,000 GiB-s, 1 GB North America egress per month | Scales to zero; max instances capped |
| Database | PostgreSQL 18 on **Compute Engine e2-micro**, us-central1 | 1 non-preemptible e2-micro per month (730 h, US regions only), 30 GB-month standard disk, 1 GB egress | Also runs the pg-boss worker and backups |
| VM outbound access | Cloud NAT (no public IP on the VM) | Not free: ≈ $1/month **[U]** | |
| Admin SSH | IAP TCP forwarding | Free **[U]** | No public SSH port |
| Second backup copy, Terraform state | **Cloud Storage**, us-central1 | 5 GB-month (US regions only), 5,000 Class A, 50,000 Class B ops | Versioned bucket |
| Container images | **Artifact Registry**, us-central1 | 0.5 GB | Cleanup policy keeps the last 3 images |
| Builds | GitHub Actions (existing); Cloud Build optional | Cloud Build 2,500 build-minutes/month | |
| Secrets | **Secret Manager** | 6 active secret versions, 10,000 accesses/month | Secrets grouped to stay ≤ 6 |
| Logs, metrics | Cloud Logging and Monitoring | 50 GiB logs per project per month; non-chargeable metrics | 30-day retention |
| Cost control | Cloud Billing budgets → Pub/Sub → Cloud Run function | Pub/Sub 10 GiB/month; Cloud Run functions 2 M invocations | §18.3 |
| Email (codes, notices) | **Not provided by GCP** | | Decision 10 (§21.2) |
| Orchestration (later, only if needed) | GKE Autopilot | Cluster fee for one cluster free; pods are paid | §9 |
| IaC | Terraform: `hashicorp/google` (7.3x series, 2026 **[U]**), `cloudflare` v5.28.1 **[V, 2026-11-06]** | Free | State in the `gcs` backend |
| Server config | Ansible (database VM only) | Free | |
| CI/CD | GitHub Actions + Workload Identity Federation (no stored Google keys) | Free quota **[U]** | CI exists in `.github/workflows/ci.yml` |

## 4. Provider Selection

**Decision (owner, 2026-11-07): Cloudflare Free + Google Cloud**, using the 90-day Free Trial and the Free Tier, then a Paid billing account.

| Concern | Cloudflare | Google Cloud |
| ------- | ---------- | ------------ |
| Strength | Free WAF/DDoS/CDN, global edge, zero-egress object storage | Managed serverless containers (Cloud Run) with a large free tier, keyless CI deploys, budgets with automated actions, regions in the Gulf and South Asia for the Paid stage, managed PostgreSQL available later |
| Weakness | Small rule quotas on Free (§7.2) | Free compute only in three US regions and only one e2-micro **[V]**; egress is expensive beyond tiny free amounts; Free Trial accounts close if the credit runs out or 90 days pass without upgrading **[V]** |
| Lock-in | Low for DNS/CDN | Low for Cloud Run (plain containers) and the VM; medium for budgets automation and IAP |

## 5. High-Level Architecture

Request flow:

```text
User (Pakistan)
 → Cloudflare DNS
 → Cloudflare CDN / WAF / DDoS, TLS at the edge
     • static assets answered from cache
     • adds a secret origin header (§10.3)
 → Cloud Run service "edura" in us-central1 (custom domain mapping)
     ingress container: web (Next.js) — rejects requests without the edge header
     sidecar container:  api (NestJS) on localhost:4000
 → Direct VPC egress into the VPC
 → e2-micro VM "edura-db" (no public IP): PostgreSQL 18 (TLS), pg-boss worker
 → Cloudflare R2: uploaded files (browser ↔ R2 directly by signed URL) and encrypted backups
```

Design principles: every public request passes Cloudflare; the database has no public address; Cloud Run is stateless and replaceable; state (PostgreSQL, R2) is the only thing that needs backups; anything lost with the Google account has a copy outside Google; **every component has a cost cap**.

**Why web and API in one Cloud Run service:** the API runs as a sidecar on `localhost:4000`. The web app's server-side calls then stay on loopback, which the app already permits in production (`API_ORIGIN` loopback rule in `frontend/web/lib/api-origin.ts`). The API trusts the web app's forwarded visitor IP from `127.0.0.1` (`TRUSTED_PROXIES`). There is one service to deploy and one instance count to cap, and no billed traffic between two services.

### 5.1 Free Tier resource budget (Stage 1)

| Resource | Free limit **[V]** | Allocation | Headroom rule |
| -------- | ------------------ | ---------- | ------------- |
| e2-micro VM hours | 730 h/month, US regions | `edura-db`, always on | A second VM (drill, staging) is short-lived and paid by the minute |
| Standard persistent disk | 30 GB-month | `edura-db` boot + data: 30 GB | Snapshots are paid; keep them incremental and few |
| Cloud Run requests | 2 M/month | Web + API, production | Alert at 1.5 M |
| Cloud Run compute | 180,000 vCPU-s + 360,000 GiB-s | 1 vCPU, 1 GiB per instance (web 512 MiB + API 512 MiB), max 1 instance at Stage 1 | Alert at 75% |
| Outbound traffic | 1 GB (Compute) + 1 GB (Cloud Run) from North America | HTML and JSON only; assets via Cloudflare cache; files via R2 | Paid beyond, ≈ $0.12/GB or more to Asia **[U]** |
| Cloud Storage | 5 GB-month, US regions | Second backup copy + Terraform state | Lifecycle rules delete old backups |
| Artifact Registry | 0.5 GB | Current + 2 previous images | Cleanup policy |
| Secret Manager | 6 active versions | Grouped secrets (§12.6) | Destroy old versions on rotation |
| Logging | 50 GiB/project/month | Application and platform logs | Exclusion filters for health checks |
| R2 (Cloudflare) | 10 GB-month | Uploads + primary backups | Pay $0.015/GB-month beyond |

**Capacity estimate for the free Cloud Run allowance [U]** (measure with k6 before promising anything): billed instance time is wall-clock time with at least one request in flight, so overlapping requests share it. At about 0.3 s per page render including API calls, 180,000 vCPU-seconds is several hundred thousand page loads a month. That covers a pilot of a few hundred daily active users. Above that, overage costs about $2.65 per extra 100,000 vCPU-seconds at 1 GiB (Tier 1: $0.000024 per vCPU-s + $0.0000025 per GiB-s **[U]**).

**e2-micro sizing [U]:** 2 shared vCPUs and 1 GB of memory. PostgreSQL tuned small (`shared_buffers` 128 MB, `max_connections` 40), the worker about 150 MB, the OS about 250 MB, plus 1 GB of swap on disk. Move up to e2-small (paid, ≈ $12/month **[U]**) at the first sign of memory pressure (§19).

## 6. Mermaid Architecture Diagram

```mermaid
flowchart TB
  user(["Users in Pakistan"])

  subgraph CF["Cloudflare - Free plan"]
    dns["DNS"]
    edge["CDN cache, WAF, DDoS, TLS<br/>adds secret origin header"]
    acc["Access: staging, admin"]
    wk["Worker cron: uptime check"]
    r2[("R2: uploads, encrypted backups")]
  end

  subgraph GCP["Google Cloud - us-central1"]
    subgraph PRJ["Project edura-prod"]
      subgraph RUN["Cloud Run service 'edura' (max instances capped)"]
        web["web - Next.js (ingress)"]
        api["api - NestJS sidecar :4000"]
      end
      subgraph VPC["VPC, private subnet"]
        db["e2-micro 'edura-db' (no public IP)<br/>PostgreSQL 18 + pg-boss worker"]
        nat["Cloud NAT (egress only)"]
      end
      gcs[("Cloud Storage: 2nd backup copy, Terraform state")]
      ar[("Artifact Registry")]
      sm["Secret Manager"]
      obs["Logging, Monitoring"]
      iap["IAP TCP forwarding (admin SSH)"]
    end
    subgraph BILL["Billing account"]
      bud["Budgets: $25/month, trial-window alerts"]
      ps["Pub/Sub topic"]
      fn["Cloud Run function: detach billing at $200"]
    end
  end

  subgraph GH["GitHub"]
    gha["GitHub Actions (Workload Identity Federation)"]
    tf["Terraform"]
  end

  user --> dns --> edge --> web
  web -->|localhost| api
  api -->|Direct VPC egress, TLS| db
  db --> nat
  nat -->|encrypted WAL + base backups| r2
  db -->|encrypted base backups| gcs
  user -->|signed URLs| r2
  wk -->|GET /readyz| edge
  iap -. SSH .-> db
  RUN -. logs, metrics .-> obs
  sm -. secrets .-> RUN
  bud --> ps --> fn

  gha -->|push images| ar
  gha -->|deploy| RUN
  gha --> tf
  tf -. provisions .-> PRJ
  tf -. provisions .-> CF
  tf -. state .-> gcs
  ar -. images .-> RUN

  classDef cloudflare fill:#fde7c8,stroke:#c4691f,color:#1b1b1b
  classDef google fill:#d6e6ff,stroke:#2457a6,color:#1b1b1b
  classDef app fill:#d8f0d8,stroke:#2e7d32,color:#1b1b1b
  classDef data fill:#efe0f7,stroke:#6a1b9a,color:#1b1b1b
  classDef iac fill:#e6e6e6,stroke:#555555,color:#1b1b1b
  classDef cost fill:#fff3b0,stroke:#9a7b00,color:#1b1b1b
  class dns,edge,acc,wk cloudflare
  class nat,sm,obs,iap,ar google
  class web,api app
  class db,r2,gcs data
  class gha,tf iac
  class bud,ps,fn cost
```

Colour key: orange = Cloudflare, blue = Google platform services, green = applications, purple = data, yellow = cost controls, grey = IaC/CI.

## 7. Cloudflare Architecture

### 7.1 Responsibilities

| Capability | Used for | Plan |
| ---------- | -------- | ---- |
| DNS | Authoritative DNS; records in Terraform | Free |
| CDN / cache | Static assets (`/_next/static`, images) so Google egress stays tiny; API responses not cached | Free |
| TLS | Edge TLS; Full (strict) to Cloud Run's Google-managed certificate | Free |
| WAF | Free Managed Ruleset plus custom rules | Free **[V]** |
| DDoS | Unmetered on every plan **[V]** | Free |
| Rate limiting | 1 rule on Free **[V]**; the app limits per visitor, account, institution and writes (`backend/src/platform/http/rate-limits.ts`) and per visitor on pages (`frontend/web/proxy.ts`) | Free |
| Request header rule | Adds the secret origin header on every request to the origin (§10.3) | Free **[U]** (Transform Rules quota on Free) |
| R2 | Uploaded files and the primary backup repository | Free to 10 GB |
| Workers | One-minute cron uptime check of `/readyz` from outside Google | Free |
| Access | Staging behind login | Free to 50 users **[U]** |

### 7.2 Free vs paid, verified limits (2026-11-06)

| Item | Free | Paid |
| ---- | ---- | ---- |
| Plan price | $0 | Pro $25/mo monthly or $20/mo annual **[V]** |
| Custom WAF rules | 70 | Pro 225 **[V]** |
| Rate-limit rules | 1 | More on paid plans **[V]** |
| Workers | 100,000 requests/day, 10 ms CPU per invocation **[V]** | $5/month minimum **[V]** |
| R2 | 10 GB-month, 1 M Class A, 10 M Class B ops, free egress **[V]** | $0.015/GB-month Standard **[V]** |

Not verified **[U]**: Free-plan limits on Transform Rules and Origin Rules; proxied wildcard DNS on Free (for `*.tenant`, Phase 2); the Free plan's request-body size limit (prefer direct-to-R2 signed uploads).

### 7.3 Zone design and rules

- One zone for the product domain (not purchased yet). The app lives at the apex (see the URL mask in `frontend/web/proxy.ts`); `staging.` behind Access; a separate registrable domain for file downloads (`cloud.md` rule); an email-sending subdomain with SPF/DKIM/DMARC once the email provider is chosen.
- Cache static assets; bypass cache for `/api/*`, `/login*`, and anything with a session cookie.
- TLS minimum 1.2, HSTS.
- **Client IP (app requirement, 2026-11-07):** the web app runs with `CLIENT_IP_HEADER=cf-connecting-ip`; the API with `TRUSTED_PROXIES=127.0.0.1,::1`. Trusting `cf-connecting-ip` is safe **only because the web app rejects requests without the secret edge header** (§10.3); Cloud Run's address is otherwise public.
- Do not geo-block Pakistan users.

## 8. Google Cloud Architecture

### 8.1 Free Tier and Free Trial facts used (official page, last updated 2026-10-27 **[V]**)

| Product | Free Tier | Used here |
| ------- | --------- | --------- |
| Compute Engine | 1 non-preemptible e2-micro per month in us-west1, us-central1 or us-east1 (by time: 730 h across all e2-micro); 30 GB-month standard persistent disk; 1 GB outbound from North America | **Yes**: database VM |
| Cloud Run | 2 M requests; 360,000 GB-s memory; 180,000 vCPU-s; 1 GB outbound from North America (request-based billing) | **Yes**: web + API |
| Cloud Run functions | 2 M invocations; 400,000 GB-s; 200,000 GHz-s; 5 GB outbound | Yes: budget kill switch |
| Cloud Storage | 5 GB-month regional, US regions only (us-east1, us-west1, us-central1); 5,000 Class A, 50,000 Class B ops; 100 GB outbound from North America | **Yes**: second backup copy, state |
| Artifact Registry | 0.5 GB | **Yes** |
| Cloud Build | 2,500 build-minutes/month (e2-standard-2) | Optional |
| Secret Manager | 6 active versions; 10,000 access operations; 3 rotation notifications | **Yes** |
| Logging and Monitoring | First 50 GiB logs per project per month; non-chargeable metrics | **Yes** |
| Pub/Sub | 10 GiB of messages | Yes: budget notifications |
| Cloud KMS | 100 key versions + 10,000 operations, only for keys from Autokey | No (app does its own encryption) |
| GKE | One Autopilot or zonal Standard cluster fee per month; compute not covered | Not now (§9) |
| reCAPTCHA | 10,000 assessments | Optional, sign-up abuse |
| Firestore, BigQuery, AI APIs | Various | **No**: not needed |

Free Trial rules that shape this plan **[V]**:

- $300 credit for 90 days; the Free Tier applies on top; usage beyond the Free Tier is paid from the credit.
- The trial account closes when the credit is spent **or** 90 days pass without upgrading. Resources stop, Compute Engine data is marked for deletion, and resources are permanently deleted after a 30-day grace period.
- Upgrading to a Paid account ends the trial but keeps the remaining credit until day 90 and keeps resources running.
- During the trial: no quota increases, no GPUs, no Marketplace.
- Free Tier limits are per billing account; unused amounts never roll over.

### 8.2 Layout

- **Projects:** `edura-prod` and `edura-staging` under one billing account; a third project `edura-ops` holds the Terraform state bucket and the budget kill-switch function, so stopping production billing never deletes the state or the switch.
- **Region:** **us-central1** for everything in the trial (Free Tier region). Cloud Run domain mappings are supported in us-central1 **[U]** (official docs, read via search).
- **Cloud Run service `edura`:** request-based billing; ingress container `web`, sidecar `api`; 1 vCPU, 1 GiB in total; concurrency 80; **max instances 1 at Stage 1** (so the app's in-process rate limiters and caches behave exactly as on one node, and compute cost has a hard ceiling), 2–3 at Stage 2; min instances 0 (cold starts accepted; min 1 costs ≈ $13/month **[U]** and is optional within the envelope); request timeout 60 s; startup CPU boost on.
- **VM `edura-db`:** e2-micro, Debian or Ubuntu LTS, 30 GB standard persistent disk, no external IP, OS Login, Shielded VM, deletion protection.
- **Labels:** `env`, `cost-center`, `free-tier=true|false` on every resource, so billing reports show anything outside the Free Tier.

## 9. Kubernetes Strategy

Cloud Run already provides what Kubernetes would be adopted for: rolling deploys, revisions with instant rollback, autoscaling and zero-to-N scaling. Edura is a modular monolith (ADR-0001). **GKE is not planned.** Revisit only if several independently deployed services appear and Cloud Run's model no longer fits. Even then, GKE Autopilot's cluster fee is free for one cluster but every pod is paid **[V]**, so it belongs to the Paid stage. PostgreSQL never moves into a cluster without a separate decision.

## 10. Networking Architecture

### 10.1 Layout

| Network | Purpose | CIDR (proposed) |
| ------- | ------- | --------------- |
| `edura-prod` VPC, subnet `db` (us-central1) | Database VM | `10.20.1.0/24` |
| `edura-prod` subnet `run` | Cloud Run Direct VPC egress addresses | `10.20.8.0/22` |
| `edura-staging` VPC | On-demand staging database | `10.10.0.0/16` |

### 10.2 Firewall rules (VPC, in Terraform)

| Rule | Direction | Source | Ports | Why |
| ---- | --------- | ------ | ----- | --- |
| PostgreSQL | ingress to `edura-db` | `run` subnet only | 5432 | Cloud Run to database |
| Admin SSH | ingress to `edura-db` | IAP range `35.235.240.0/20` only **[U]** | 22 | IAP TCP forwarding, no public SSH |
| Everything else | ingress | deny | | Default deny |
| Egress | egress | allow via Cloud NAT | 443, 53, 123 | Updates, R2, image pulls |

The VM has **no external IP**, so nothing on the internet can open a connection to it.

### 10.3 Ingress, TLS, origin lock

- **Domain:** Cloud Run domain mapping for the apex, proxied by Cloudflare. Certificate issuance may need the record set to "DNS only" until Google issues its certificate **[U]**. Fallbacks: a Cloudflare Origin Rule that overrides the Host header to the `run.app` address, or a small Cloudflare Worker that forwards to it (counts against 100,000 requests/day).
- **Origin lock (required app change before go-live):** a Cloud Run service is reachable on its `run.app` address and through Google's front ends, bypassing Cloudflare. Cloudflare therefore adds a long random header (for example `x-edura-edge`) on every request. `frontend/web/proxy.ts` must reject requests that lack it with a constant-time comparison. Without this, anyone could skip the WAF and forge `cf-connecting-ip` past the rate limits. The secret lives in Secret Manager and in the Cloudflare rule, and is rotated quarterly. A paid load balancer with Cloud Armor would be the managed alternative; it is not justified at this stage.
- **TLS:** Cloudflare edge ↔ Cloud Run over HTTPS; Cloud Run ↔ PostgreSQL with TLS (`DATABASE_SSL=require` is already enforced in production by `backend/src/platform/config/env.ts`; Ansible issues the server certificate).
- **Database connections:** each API instance's pool is capped so that max instances × pool + worker stays under `max_connections`; PgBouncer joins at Stage 2.

### 10.4 Latency from Pakistan

Cloudflare's edge in or near Pakistan answers static assets quickly, but every API call and page render goes to Iowa. Measure from Karachi, Lahore and Islamabad (timed `curl` to a test Cloud Run service in us-central1 and, for comparison, me-central1, me-central2, asia-south1, asia-south2) during week one of the trial. The answer decides when Stage 3's region move happens.

## 11. Database Architecture

### 11.1 Options compared

| Option | Cost in trial | Verdict |
| ------ | ------------- | ------- |
| **A. PostgreSQL 18 on the free e2-micro** | $0 | **Start here**, with encrypted off-Google backups from day one |
| B. Same on a paid e2-small / e2-medium | ≈ $12 / ≈ $24 per month **[U]** | First upgrade when memory is short |
| C. Cloud SQL for PostgreSQL | Paid; the 30-day trial instance must not hold real data | **Recommended for the Paid stage** if the owner prefers managed backups and point-in-time recovery |
| D. AlloyDB / Spanner trials | Trials only | Rejected for production data |
| E. Firestore (free) | $0 | Rejected: Edura needs PostgreSQL row-level security |

### 11.2 Recommended design

- PostgreSQL 18 (ADR-0002) in Docker or as a package on `edura-db`, data directory on the persistent disk, TLS on, `pg_hba.conf` allowing only the `run` subnet.
- **Backups:** pgBackRest or WAL-G, encrypted client-side, WAL continuously plus incremental base backups, primary repository on **R2**, second copy on **Cloud Storage** (us-central1, free 5 GB).
- **Worker:** the pg-boss worker runs on the same VM. It needs a long-running process, which Cloud Run with request-based billing does not provide.
- **Roles:** the existing `app_migrator` / `app_runtime` / `app_platform` separation with the connection ceilings and timeouts from `backend/src/platform/db/bootstrap.ts`, sized down for 1 GB of memory.
- **Monitoring:** disk use, memory and swap, connection count, backup age.

### 11.3 Honest warning

The free VM has 1 GB of memory and a shared CPU, and is a single point of failure. Do not store real student data until a base backup and WAL archive run unattended, a full restore has been executed and timed, a backup-age alert has fired in a test, and the Hetzner rebuild (§20) has been rehearsed once from R2.

## 12. Infrastructure as Code

### 12.1 Who manages what

| Layer | Tool |
| ----- | ---- |
| GCP projects, APIs, IAM, VPC, firewall, Cloud NAT, VM, Cloud Run service, domain mapping, Artifact Registry, buckets, Secret Manager secrets (not values), budgets, Pub/Sub, kill-switch function, Workload Identity Federation | **Terraform** (`hashicorp/google`) |
| Cloudflare zone, DNS, WAF, header rule, R2 buckets, Access, Worker | **Terraform** (`cloudflare`, pinned v5) |
| Database VM software (PostgreSQL, TLS, backups, worker, hardening) | **Ansible** (reused unchanged for the Hetzner exit path) |
| Releases | GitHub Actions: build, push, `gcloud run deploy` with the image digest |
| Schema and roles | Drizzle migrations and the repo's `migrate.js`, run as a Cloud Run job before each release |
| Secret values | SOPS + age in git, written to Secret Manager by CI |

### 12.2 Repository layout (proposed, not created)

```text
infra/
  bootstrap/      one-time: edura-ops project, state bucket, Workload Identity Federation, budgets
  envs/
    staging/
    production/
  ansible/        database VM roles
```

### 12.3 State

The `gcs` backend in the `edura-ops` project with **object versioning** on and native state locking **[U]** (confirm against HashiCorp's backend page at implementation). A CI step copies the state to R2 after each apply, so the infrastructure description survives losing the Google account.

### 12.4 Change review

1. Pull requests touching `infra/` run `fmt`, `validate`, tflint, an IaC scan and `plan`.
2. Owner approves; no merge without approval (standing rule).
3. Apply the saved plan from a workflow the owner starts by hand (`workflow_dispatch`) on `main`. GitHub environments with required reviewers are not available for private repositories on GitHub Free **[V]** (they need GitHub Pro or Team); upgrading would add them.
4. A weekly drift check runs `plan -detailed-exitcode`.
5. **Every plan shows its cost impact** (for example Infracost **[U]**, or a manual line in the pull request) during the trial.

### 12.5 Secrets

| Secret | Where |
| ------ | ----- |
| Google credentials for CI | **None stored.** GitHub OIDC → Workload Identity Federation → a deploy service account limited to its project |
| Cloudflare API token | One **repository secret** (`CLOUDFLARE_API_TOKEN`), scoped to the zone and the few permissions Terraform needs; rotated quarterly. On GitHub Free any workflow on any branch can read repository secrets, which is acceptable while the owner is the only collaborator; deploy workflows run only on `main` |
| Google deploy identity in GitHub | **No secret.** Non-secret repository variables only: workload identity provider name, deploy service account, project ID. Google itself only accepts tokens from this repository's `main` branch (attribute condition on the identity pool), which holds even without GitHub environments |
| App secrets (`APP_ENCRYPTION_KEY`, DB passwords, edge header secret, R2 keys, email credentials) | SOPS in git → **grouped into at most 6 Secret Manager secrets** (for example `app-core`, `db-runtime`, `db-admin`, `edge`, `storage`, `email`) to stay inside the free 6 active versions; old versions destroyed on rotation |
| Backup encryption key | Offline and in a password manager, separately from both clouds |

## 13. CI/CD Architecture

Current state: `.github/workflows/ci.yml` runs lint, typecheck, Drizzle drift check, tests, build and audit. Nothing deploys.

```text
Pull request : existing CI + terraform plan (infra/) + image builds (no push)
main         : CI → build web and api images (amd64; GCP e2 and Cloud Run are x86) → push to Artifact Registry
               → deploy to staging (only while a staging database exists) → smoke tests
production   : owner starts the workflow by hand → backup-age check → migration job → new Cloud Run revision
               with 0% traffic → /readyz check → shift 100% → keep the previous revision for instant rollback
```

- **Required before the first deploy:** a `frontend/web/Dockerfile` (only `backend/Dockerfile` exists today), a Cloud Run service definition with the API sidecar, and a startup probe for both containers.
- **Images:** built once and promoted unchanged; pinned base images; scanned; Artifact Registry cleanup keeps 3.
- **Build minutes:** GitHub Actions free quota for a private repo is **[U]**; Cloud Build's 2,500 free minutes a month is the fallback.

## 14. Security Architecture

| Area | Control | Phase |
| ---- | ------- | ----- |
| Accounts | MFA (2-Step Verification) on the Google account and Cloudflare; the billing administrator account used only for billing | 1 |
| Least privilege | Separate projects; deploy service account limited to Cloud Run and Artifact Registry in its project; no owner role in CI; Cloudflare tokens scoped | 1 |
| Keyless CI | Workload Identity Federation; no service-account key files exist | 1 |
| Origin lock | Secret edge header checked by the web app (§10.3); Cloudflare WAF and rate limits in front | 1 |
| Network | Database VM with no public IP; firewall allows PostgreSQL only from the Cloud Run subnet; SSH only via IAP | 1 |
| Containers | Non-root, read-only filesystem where Cloud Run allows, no secrets in images, pinned and scanned | 1 |
| TLS | Edge TLS 1.2+, HSTS; PostgreSQL TLS | 1 |
| Data at rest | Google encrypts disks and buckets by default **[U]**; the app encrypts contact data and secrets itself (already built); backups encrypted before upload | 1 |
| Backups | Write-only credentials on the database VM; separate read credentials for restores; copies on two vendors | 1 |
| Cost as security | Budgets, max instances, kill switch (§18): runaway usage or abuse cannot exhaust the credit | 1 |
| Detection | Security Command Center Standard (free) **[V]**; alerts on login-failure spikes, denied cross-tenant attempts, IAM changes (Cloud Audit Logs) | 1–2 |
| Supply chain | Dependency audit (exists), pinned actions, image scanning, SBOM | 1 |

No legal-compliance claims. Hosting Pakistani minors' data in the US, and later in the Gulf or India, needs a legal check before launch (§21.2).

## 15. Environment Strategy

| Aspect | Development | Staging | Production |
| ------ | ----------- | ------- | ---------- |
| Where | Local machine (the only active environment today) | Project `edura-staging`: Cloud Run service (scales to zero) + **on-demand** database VM created for a rehearsal and destroyed after | Project `edura-prod` |
| Cost | $0 | Cents per rehearsal **[U]** | §18 |
| Data | Synthetic | Synthetic only, never production copies | Real, encrypted backups |
| Access | `127.0.0.1` | Cloudflare Access | Public via Cloudflare only |
| Deploy | `pnpm dev:*` | From `main` while the staging database exists | Started by the owner by hand, revision rollback |

## 16. Monitoring and Observability

| Stage | Metrics | Logs | Errors | Alerts | Uptime |
| ----- | ------- | ---- | ------ | ------ | ------ |
| 1 | Cloud Run and VM metrics in Cloud Monitoring (free metrics **[V]**) | Cloud Logging, 30-day retention, health checks excluded | Sentry free tier or GlitchTip **[U]** | Cloud Monitoring alert policies → email | Cloudflare Worker cron on `/readyz` (outside Google) |
| 2–3 | + `postgres_exporter` via the Ops Agent **[U]** | Same | + OpenTelemetry in the API (ADR-0002) | Same | + a Cloud Monitoring uptime check |

Alerts that matter: 5xx rate, p95 latency, Cloud Run instance count at its maximum, database memory and swap, disk above 80%, connection count, **backup age and restore-test failure**, login-failure spikes, denied cross-tenant attempts, and the **cost alerts in §18.3**.

## 17. Backup and Disaster Recovery

### 17.1 Layers

| What | How | Where | Retention |
| ---- | --- | ----- | --------- |
| PostgreSQL WAL | Continuous archiving, RPO ≤ 15 min | **R2** (write-only credential) | 7–14 days |
| Base backups | Incremental, encrypted client-side | **R2** + **Cloud Storage** us-central1 | Fit within free sizes at pilot scale: 14 daily + 3 monthly to start |
| VM disk | Weekly snapshot | Google | 2 snapshots; convenience only |
| Uploaded files | R2 (no versioning or object lock **[V]**) + weekly encrypted sync to Cloud Storage | R2 + GCS | 30 days for deletions |
| Terraform state | `gcs` with versioning + copy to R2 | GCS + R2 | 90 days |
| Secrets and keys | Password manager + offline copy | Owner | n/a |

### 17.2 Scenarios

| Scenario | Response | Target |
| -------- | -------- | ------ |
| Database VM lost | Terraform recreates it; Ansible configures it; restore base + WAL from R2 | RTO ≤ 4 h, RPO ≤ 15 min |
| Bad migration or human error | Point-in-time recovery into a new database, verify, repoint | RTO ≤ 4 h |
| Bad release | Shift traffic back to the previous Cloud Run revision | Minutes |
| Kill switch fired (billing detached) | Investigate the cost cause, fix it, re-attach billing; resources resume | Hours; data kept |
| Trial closed by accident | Upgrade during the 30-day grace period to recover **[V]**; otherwise rebuild from R2 | Days |
| **Google account suspended** | Hetzner exit runbook (§20) from R2 backups | RTO ≤ 24 h **[U]**; rehearsed once |
| us-central1 outage | Accept at pilot; rebuild in another US region from R2 | Hours |
| Cloudflare outage | Public access down; documented fallback DNS to the Cloud Run address | Accepted risk |

### 17.3 Drills

Weekly: a scheduled GitHub Action creates a short-lived VM (e2-micro or spot e2-small, about an hour, cents **[U]**), restores the latest backup from R2, checks row counts and checksums, reports, and deletes everything. Quarterly: full rebuild of `edura-db` from nothing. Once before real data: the account-loss scenario on Hetzner.

## 18. Cost Control and Estimation

### 18.1 Expected monthly charges, Stage 1 (trial)

| Item | Free Tier covers | Expected charge **[U]** |
| ---- | ---------------- | ----------------------- |
| e2-micro VM, 730 h | Yes | $0 |
| 30 GB standard disk | Yes | $0 |
| Cloud NAT: 1 VM × 730 h × $0.0014 | No | ≈ $1.02 |
| NAT data processing: ≈ 5 GiB × $0.045 | No | ≈ $0.23 |
| Cloud Run (pilot traffic, max 1 instance) | Yes | $0 |
| Internet egress beyond the free 1 GB + 1 GB: ≈ 5–10 GB × ≈ $0.12+ | Partly | ≈ $0.60–1.50 |
| Artifact Registry ≈ 1 GB (0.5 free) | Partly | ≈ $0.05 |
| Disk snapshots ≈ 10 GB | No | ≈ $0.50 |
| Weekly restore-drill VM, 4 × 1 h | Mostly | ≈ $0.05 |
| Cloud Storage ≤ 5 GB, Secret Manager ≤ 6, Logging ≤ 50 GiB | Yes | $0 |
| Cloudflare: Free plan, R2 ≤ 10 GB, Workers | Yes | $0 |
| **Total** | | **≈ $3–5/month ≈ $9–15 over 90 days** |

Optional extras inside the envelope **[U]**: Cloud Run min instances 1 (≈ $13/month, removes cold starts); e2-small database VM (≈ $12/month); Cloud Run max instances 2–3 (overage only if traffic exceeds the free compute).

### 18.2 The 90-day credit envelope

| Level | Monthly | 90 days | Share of $300 |
| ----- | ------- | ------- | ------------- |
| Planned (Stage 1) | ≈ $3–5 | ≈ $9–15 | 3–5% |
| With all optional extras | ≤ $35 | ≤ $105 | ≤ 35% |
| Alert levels | $25/month budget | $50, $100 trial-window alerts | 17%, 33% |
| **Automatic stop** | | **$200** | **67%** |
| Credit (closure point) | | $300 | 100%, never reached |

### 18.3 Guardrails (all created by Terraform in `infra/bootstrap`, before any workload)

1. **Budgets that measure credit consumption.** Configure budgets on **gross cost, with credits excluded from the calculation**, so alerts track how much credit is being used **[U]** (budget option name to confirm in the console). Monthly budget $25 with emails at 20/50/90/100% of actual and 100% of forecast. A custom-period budget covering trial day 0–90 with alerts at $50 and $100.
2. **Kill switch at $200.** The trial-window budget publishes to a Pub/Sub topic; a Cloud Run function in `edura-ops` **detaches billing from `edura-prod` and `edura-staging`** when cumulative cost reaches $200 (Google's documented "cap costs by disabling billing" pattern **[U]**). This stops the projects' paid services: an outage by design, with data kept and recoverable by re-attaching billing. It prevents the trial from ending in closure and deletion.
3. **Hard technical caps:** Cloud Run max instances (1 at Stage 1); request timeout 60 s; Artifact Registry cleanup policy; Cloud Storage lifecycle rules; log exclusion filters and default retention; no GPUs (impossible in the trial anyway **[V]**); a single e2-micro always-on VM.
4. **Region discipline:** everything that should be free lives in **us-central1**. Free Tier compute, disk and Cloud Storage do not apply elsewhere **[V]**.
5. **Forbidden during the trial:** Cloud SQL, AlloyDB, Spanner, Bigtable and Looker trials for production use; GKE; load balancers; Memorystore; Marketplace; any resource without a `free-tier` label.
6. **Edge protection of the bill:** Cloudflare caching, WAF and rate limiting keep Google egress and Cloud Run time small even under abuse; the app's own rate limits cap work per visitor.
7. **Weekly review** during the trial: the billing report by SKU, remaining credit and days, Free Tier headroom (§19 table).

### 18.4 Calendar

| Day | Action |
| --- | ------ |
| 0 | Sign up (card or bank verification; authorisation hold of $0–1 **[V]**); create `edura-ops` and the guardrails first |
| 1–7 | Staging, latency measurements (§10.4), first restore drill |
| 14 | Production Stage 1 if the gates in §22 pass |
| Weekly | Cost review (§18.3 item 7) |
| **75** | **Upgrade to a Paid billing account** (remaining credit stays usable until day 90; nothing stops) **[V]**; re-point budgets to paid-account levels |
| 90 | Credit expires; Free Tier continues; Stage 1 bill ≈ $3–5/month |
| 90+ | Paid ("premium") stage: decide the region move and managed PostgreSQL (§19, Stage 3) |

### 18.5 After the trial (Paid account)

| Shape | Monthly **[U]** |
| ----- | --------------- |
| Same as Stage 1 (us-central1) | ≈ $3–5 |
| Stage 3a: Cloud Run + database VM e2-small in a region near Pakistan (Free Tier compute no longer applies outside the US) | ≈ $20–40 |
| Stage 3b: as 3a with Cloud SQL for PostgreSQL (smallest tier) instead of the VM | ≈ $30–60 |

Re-price with Google's live calculator before committing; regional prices in the Gulf and South Asia were not verified.

### 18.6 Business reality

At PKR 30 per student per month (`docs/subscription-model.md`), Stage 1 costs about PKR 1,400 a month, covered by about 50 paying students. Stage 3b at ≈ $45 (≈ PKR 12,600) needs about 420.

## 19. Scalability Roadmap

Move up a stage only on a **signal**. Each step uses the same container images.

| Stage | Shape | Introduce when | Monthly |
| ----- | ----- | -------------- | ------- |
| 0 | Local only | Now | $0 |
| 1 (trial) | Cloud Run `edura` (max 1) + free e2-micro PostgreSQL + Cloudflare Free + R2 | Owner approves; first pilot institution | ≈ $3–5 |
| 2 (trial) | Cloud Run max 2–3; PgBouncer; database VM to e2-small if memory is short; optional min instance 1 | Instance count at max for long periods, cold starts hurt, database swaps | ≤ $35 |
| 3 (paid, after day 90) | **Region move near Pakistan** and/or **Cloud SQL for PostgreSQL** | Measured latency complaints; wish to stop operating the database | ≈ $20–60 |
| 4 | Valkey/Redis (Memorystore or on a VM) so rate limits and caches are shared across instances; bigger database tier | More than 3 Cloud Run instances regularly | ≈ $60–120 |
| 5 | Database high availability (Cloud SQL HA or a replica), multi-zone | Paying customers with an availability commitment | ≈ $120–250 |
| 6 | Multi-region | A regulator or customer requirement | $300+ |

**Free Tier ceilings: what runs out first**

| Limit **[V]** | Watch | Action when near |
| ------------- | ----- | ---------------- |
| e2-micro 1 GB memory | Swap use, query latency | e2-small (paid) |
| Cloud Run 180,000 vCPU-s / 360,000 GiB-s | Billed instance time | Accept overage (cents to dollars) or optimise renders |
| Cloud Run 2 M requests | Monthly count | $0.40 per extra million **[U]** |
| Outbound 1 GB + 1 GB | Egress SKUs in billing | More caching at Cloudflare; files only via R2 |
| Standard disk 30 GB | Database + WAL size | Larger disk (paid), or prune |
| Cloud Storage 5 GB | Second backup copy | Shorter retention there |
| Artifact Registry 0.5 GB | Image storage | Tighter cleanup |
| Secret Manager 6 versions | Active versions | Group or destroy old versions |
| R2 10 GB | Uploads + backups | $0.015/GB-month |

Do **not** introduce: GKE, microservices, a service mesh, Redis before more than one instance, multi-region, or anything paid during the trial without a signal and owner approval.

## 20. Vendor Lock-in, Portability and the Exit Path

| Component | Lock-in | Exit path |
| --------- | ------- | --------- |
| Cloud Run | Low | Same images run under Docker Compose behind Cloudflare Tunnel on any VM |
| Compute Engine VM | Low | Terraform module swap; Ansible unchanged |
| Cloud Storage, Artifact Registry | Low | S3-compatible storage; any registry |
| Secret Manager, IAP, budgets automation | Low–medium | SOPS files; SSH over Cloudflare Access; provider billing alerts |
| PostgreSQL (no vendor extensions) | Low | Dump or logical replication anywhere |
| R2, Cloudflare edge | Low–medium | S3 API; DNS records recreated elsewhere |
| Terraform | Low | OpenTofu |

**Exit runbook (rehearse once before real data):** Hetzner, the original plan, is the nearest paid fallback. Facts from 2026-11-06 **[V]**: CPX12 (1 vCPU / 2 GB) €11.99/month excl. VAT, IPv4 €0.50/month. Steps: Terraform for one server with no inbound firewall rules, the same Ansible roles, Docker Compose with web, API and worker, restore PostgreSQL from R2, a Cloudflare Tunnel connector, then switch DNS.

## 21. Risks and Limitations

### 21.1 Risk register

| Risk | Impact | Mitigation |
| ---- | ------ | ---------- |
| Credit exhausted or 90 days pass without upgrade **[V]** | Account closed, resources stopped, then deleted | §18 envelope, alerts, $200 kill switch, day-75 upgrade |
| Kill switch fires | Planned outage | Alerts at $50/$100 give weeks of warning first |
| Latency to us-central1 from Pakistan | Slower pages | Cloudflare caching; measure in week one; Stage 3 region move |
| e2-micro too small (1 GB) | Slow database under load | Tuning, swap, early move to e2-small |
| Cloud Run cold starts at min 0 | First request after idle is slow | Startup CPU boost; optional min instance 1 |
| Origin bypass via `run.app` | WAF skipped, client IP forged | Required edge-header check (§10.3) before go-live |
| Per-instance rate limits and caches when max instances > 1 | Limits are per instance | Max 1 at Stage 1; Valkey at Stage 4 |
| Self-managed PostgreSQL | Data loss, long recovery | §11.3 gate, weekly drills, two-vendor backups; Cloud SQL at Stage 3 |
| Single Google account holds production | Suspension = outage | R2 backups; rehearsed Hetzner exit |
| Free Tier terms change (30 days' notice **[V]**) | New charges | Re-check monthly; budgets catch it |
| No email service in GCP | One-time codes cannot be sent | Decision 10 |
| Data residency (US now, Gulf/India later) | Legal exposure | Legal review; no compliance claims |
| Cloudflare dependency | Public access lost | Documented fallback DNS |
| Billing setup from Pakistan (card, bank verification) **[U]** | Cannot start | Verify at sign-up |

### 21.2 Unresolved decisions (owner input needed)

| # | Decision | Options and recommendation | Needed by |
| - | -------- | -------------------------- | --------- |
| 1 | **Trial region** | us-central1 (recommended; Free Tier, domain mapping) vs us-east1 | Before sign-up |
| 2 | **Paid-stage region** | me-central1 (Doha), me-central2 (Dammam), asia-south1 (Mumbai), asia-south2 (Delhi): by measured latency and legal review | Day 60 |
| 3 | **Database after the trial** | Self-hosted VM vs Cloud SQL for PostgreSQL (recommended for a solo operator) | Day 75 |
| 4 | **Kill-switch threshold** | $200 recommended; lower is safer, higher allows more headroom | Before sign-up |
| 5 | **Min instances** | 0 (free, cold starts) vs 1 (≈ $13/month **[U]**) | Stage 1 |
| 6 | **Domain hookup** | Cloud Run domain mapping (recommended) vs Cloudflare Origin Rule vs Worker proxy | Stage 1 |
| 7 | **Backup tool** | pgBackRest vs WAL-G | Stage 1 |
| 8 | **Terraform vs OpenTofu** | Default Terraform | Implementation |
| 9 | **Error tracking** | Sentry free vs GlitchTip | Stage 1 |
| 10 | **Email provider** (one-time codes) | Cloudflare Email Sending, or a free-tier transactional provider (Resend, Brevo) **[U]**; GCP has none | Stage 1 |
| 11 | **Domain and registrar** | Not purchased | Before staging |
| 12 | **Legal review** of hosting minors' data in the US and later the chosen region | | Before launch |

### 21.3 Differences from `cloud.md` and ADR-0006 (not yet edited)

1. **Hosting:** ADR-0006 and `cloud.md` assume a paid VM provider (Hetzner); this plan uses GCP Cloud Run + Compute Engine. A superseding ADR is needed if approved.
2. **Database:** ADR-0006 chooses Neon; this plan self-hosts during the trial and recommends Cloud SQL for PostgreSQL at Stage 3.
3. **Edge:** ADR-0006 puts Caddy at the edge; here Cloudflare is the edge and Cloud Run the origin, with no Caddy.
4. **Backup store:** `cloud.md` D4 assumes a versioned backup bucket; R2 has none, so Cloud Storage (versioned) holds the second copy.
5. **Costs:** `cloud.md` D1 estimated a pilot at PKR 20,000–35,000/month; this plan's pilot is ≈ $3–5 (≈ PKR 1,400).
6. Update ADR-0006 and `cloud.md` in a separate change once approved.

## 22. Implementation Roadmap

Nothing below is started. Each step needs the owner's approval before any account, spend or DNS change.

| Step | Work | Output | Gate |
| ---- | ---- | ------ | ---- |
| 0 | Owner answers decisions 1, 4, 10, 11, 12 | Updated ADR and this file | Owner |
| 1 | Buy the domain; Cloudflare account with MFA; zone on Cloudflare | DNS ready | Owner |
| 2 | Google sign-up (Free Trial), MFA; **day-0 guardrails**: `edura-ops` project, budgets, Pub/Sub, kill-switch function, tested with a fake notification | Cost protection live | **Before any workload** |
| 3 | `infra/bootstrap`: state bucket (versioned), Workload Identity Federation, deploy service accounts | Keyless CI | Plan reviewed |
| 4 | App changes: edge-header check in `frontend/web/proxy.ts`; `frontend/web/Dockerfile`; Cloud Run service definition with the API sidecar and probes | Deployable images | Code review |
| 5 | Terraform staging: VPC, firewall, NAT, on-demand database VM, Cloud Run, Access | Reproducible staging | Plan approved |
| 6 | Ansible: PostgreSQL 18 with TLS, small-memory tuning, backups, worker | Database VM by one command | Staging |
| 7 | Latency measurement from Pakistan (§10.4) | Region data for Stage 3 | Owner |
| 8 | Email provider wired to the app's `OtpService` | Codes delivered | Staging |
| 9 | Backups to R2 + GCS; weekly restore drill; backup-age alert; **Hetzner exit rehearsal** | Proven RPO/RTO and exit | **Gate before real data** |
| 10 | Monitoring and uptime alerts | Alerting | Staging |
| 11 | Production Stage 1 with domain mapping and Cloudflare rules | Live pilot | Owner approval |
| 12 | Weekly cost review; **day 75: upgrade to Paid** | Trial completed safely | Owner |

## 23. Official References

**Google Cloud**

- GitHub environments availability (private repositories need Pro or Team): <https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments>
- Free Program, Free Trial and Free Tier limits (official page, last updated 2026-10-27; text supplied by the owner on 2026-11-07): <https://cloud.google.com/free/docs/free-cloud-features>; overview <https://cloud.google.com/free>
- Cloud Run pricing (read via search; rates **[U]**): <https://cloud.google.com/run/pricing>
- Cloud Run custom domains (read via search; regions **[U]**): <https://docs.cloud.google.com/run/docs/mapping-custom-domains>
- Cloud NAT pricing (read via search; **[U]**): <https://cloud.google.com/nat/pricing>
- Network pricing (egress; **[U]**): <https://cloud.google.com/vpc/network-pricing>, <https://cloud.google.com/network-tiers/pricing>
- Compute Engine pricing (e2 prices from third-party aggregators, **[U]**): <https://cloud.google.com/compute/vm-instance-pricing>; aggregator <https://gcloud-compute.com/e2-medium.html>
- Billing budgets and programmatic notifications: <https://cloud.google.com/billing/docs/how-to/budgets>, <https://cloud.google.com/billing/docs/how-to/notify>
- Terraform Google provider: <https://registry.terraform.io/providers/hashicorp/google/latest>; `gcs` backend <https://developer.hashicorp.com/terraform/language/backend/gcs>

**Cloudflare** (checked 2026-11-06)

- Plans: <https://www.cloudflare.com/plans/>; R2 pricing <https://developers.cloudflare.com/r2/pricing/>; Workers pricing <https://developers.cloudflare.com/workers/platform/pricing/>; rate limiting <https://developers.cloudflare.com/waf/rate-limiting-rules/>; Terraform provider <https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs>

**Exit path and tooling**

- Hetzner Cloud (prices from 2026-11-06): <https://www.hetzner.com/cloud/>
- pgBackRest <https://pgbackrest.org/>; WAL-G <https://github.com/wal-g/wal-g>; OpenTofu <https://opentofu.org/>
- Project docs: `cloud.md`, `docs/decisions/0001`, `0002`, `0006`, `docs/security-audit.md`
