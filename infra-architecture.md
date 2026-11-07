# infra-architecture.md: Infrastructure Source of Truth (Cloudflare + Hetzner)

| | |
| --- | --- |
| **Status** | Architecture plan only. **Nothing is provisioned, purchased, deployed or configured.** No Terraform exists yet. |
| **Written / prices verified** | 2026-11-06 (marked **[V]** = read from an official page that day; **[U]** = unverified, estimate or secondary source, re-check before relying on it) |
| **Scope** | Edura (this monorepo): NestJS API, Next.js web, PostgreSQL 18, pg-boss jobs, object storage. Market: Pakistan. Solo developer. |
| **Relationship to other docs** | Extends `cloud.md` Parts B–D and ADR-0006. Where they differ, the differences are listed in §21.3 and need an owner decision; those documents are **not** edited by this one. |
| **Rule** | Local development is still the only active environment. Creating any account, server, DNS record or bucket needs the owner's explicit approval. |
| **Update rule** | Consult this file first for any hosting, deployment, Terraform, Kubernetes, networking or scaling question. Update it in the same change whenever a decision changes. |

Currency assumptions (same as `cloud.md`): EUR 1 ≈ USD 1.16 ≈ PKR 325. All Hetzner prices are **excluding VAT**. Whether VAT applies to a Pakistan-based customer is **[U]**: check at sign-up.

---

## 1. Executive Summary

Run Edura on **Cloudflare (free edge) in front of a single small Hetzner VM running Docker Compose**, with PostgreSQL on that VM (later a dedicated VM) and encrypted continuous backups to Cloudflare R2. Describe everything with Terraform from the first server onward, configure servers with Ansible, and deploy with GitHub Actions. **Do not start with Kubernetes**: introduce k3s only when there are several services or several nodes to coordinate (Stage 4).

Key points:

- **Owner's minimal baseline (§5.1) is adopted:** Cloudflare Free for edge (and, if a spike passes, frontend hosting); one small paid Hetzner VM with Docker, the backend API and PostgreSQL; free tooling (Terraform, GitHub Actions, Docker). k3s and Prometheus/Grafana are free software but are deferred until their signals in §19 appear, because they consume RAM a small VM does not have.
- **Cheapest honest start:** about **€8 (≈ $10) per month** for one 1 GB VM plus backups (only plausible with the frontend off the VM), or about **€15 (≈ $17) per month** for the 2 GB VM I recommend with everything on one box. The 2 GB figure is above the $0–10 target; §18 explains why.
- **Hetzner is no longer the "€4 VPS" it was.** Prices rose on 2026-04-01 and 2026-06-15, and the cheapest line (CX/CAX, Cost-Optimized) is shown as **"currently unavailable"** on Hetzner's own pages today. The orderable entry point is the CPX line from **€6.49**. Our architecture is portable so a price or capacity change is an inconvenience, not a crisis (§20).
- **Biggest risk is self-managed PostgreSQL**, because a solo developer owns backups, restores and failover. The mitigation is automated WAL archiving plus scheduled restore drills before any real student data is stored. The alternative (managed Postgres, as in ADR-0006) costs more and is kept as a fallback (§11).
- **Biggest open question for Pakistan users is latency** to Hetzner's EU locations versus Singapore (Singapore has far less included traffic and higher prices). It must be measured, not assumed (§21.2).

## 2. Infrastructure Objectives

| # | Objective | How it is measured |
| - | --------- | ------------------ |
| 1 | Minimum monthly spend; pay for capacity only when a signal demands it | Cost scenarios in §18; upgrade signals in §19 |
| 2 | Reproducible: any environment can be rebuilt from git | Terraform + Ansible + CI; restore drill rebuilds a VM from scratch |
| 3 | Secure by default from the first server | §14 controls exist at Stage 1, not later |
| 4 | Simple first, Kubernetes later, and only with a reason | Stage gates in §19 |
| 5 | Portable: standard images, PostgreSQL, S3 API; exit path to AWS/Azure/GCP | §20 |
| 6 | Recoverable: RPO ≤ 15 min, RTO ≤ 4 h (targets from `cloud.md`, **to be proven by drills**) | §17 |
| 7 | Operable by one person | Few moving parts, runbooks, alerts that matter |

Non-objectives for now: multi-region, 99.99% availability, a service mesh, a managed-everything platform.

## 3. Technology Stack

| Layer | Choice | Tier | Notes |
| ----- | ------ | ---- | ----- |
| DNS, CDN, TLS, WAF, DDoS | Cloudflare **Free** plan | Free | Pro $20/mo annual, $25/mo monthly **[V]** only if needed |
| Edge tunnel (origin hiding) | Cloudflare Tunnel (`cloudflared`) | Believed free **[U]** | Pricing not stated on the docs pages I read; confirm before relying on it |
| Object storage | Cloudflare R2 | Free to 10 GB, then usage-based | $0.015/GB-month, no egress fee **[V]** |
| Static / edge compute (optional) | Cloudflare Pages, Workers | Free tiers | Not required for Edura's Stage 1 (§7.5) |
| Compute | Hetzner Cloud VMs | Paid, hourly with monthly cap **[V]** | CPX line available; CX/CAX flagged unavailable **[V]** |
| Block storage / extra backup | Hetzner Volumes, Backups, Storage Box | Paid | §18 |
| Containers | Docker + Compose (Stages 1–3) | Free | Same OCI images later run on k3s |
| Orchestration (later) | k3s (recommended), RKE2 (alternative) | Free software | §9 |
| Database | PostgreSQL 18 (self-hosted first) | Free software | pgBackRest or WAL-G for backups (§11, §17) |
| Cache / queue | None now: pg-boss on Postgres, in-process rate limits | n/a | Redis (or Valkey) only on measured need (ADR-0002) |
| IaC | Terraform (`hcloud` v1.70.2, `cloudflare` v5.28.1 as of 2026-11-06 **[V]**) | Free | OpenTofu v1.13.9 is a drop-in alternative (§12.8) |
| Server config | Ansible | Free | |
| K8s packaging | Helm | Free | Stage 4+ |
| CI/CD | GitHub Actions + GHCR | Free quota **[U]** | CI already exists in `.github/workflows/ci.yml` |
| Observability | Prometheus, Grafana, Loki, OpenTelemetry Collector | Free software, self-hosted | §16 |
| Secrets | GitHub environment secrets, SOPS + age | Free | §12.6 |

## 4. Cloud Provider Selection

**Decision: Cloudflare + Hetzner, no AWS/Azure/GCP as primary.** Reasons are cost (Hetzner VM prices are a fraction of hyperscaler equivalents at this size, and R2 has no egress fees), simplicity, and mature Terraform providers for both (verified: the `hcloud` and `cloudflare` providers expose servers, networks, firewalls, volumes, load balancers, DNS, rulesets, R2, tunnels and Pages, §12.2).

| Concern | Cloudflare | Hetzner |
| ------- | ---------- | ------- |
| Strength | Free WAF/DDoS/CDN, global edge, zero-egress object storage, tunnels | Cheap, fast NVMe VMs, private networks and stateful firewalls at no extra cost, ISO 27001 for German/Finnish sites **[V]**, 99.9% uptime SLA **[V]** |
| Weakness | Free plan has small rule quotas (§7.2); terms of service limit serving large non-HTML media through the CDN **[U]** (use R2 for files) | Fewer managed services (no managed Postgres in this plan), **capacity restrictions and two price rises in 2026** **[V]**, limited regions, small account support for Pakistan billing **[U]** |
| Lock-in | Low for DNS/CDN, medium for Workers/Tunnel | Low (plain VMs) |

AWS/Azure/GCP appear only as a documented migration target (§20). Introducing one as a primary provider requires a justified reason recorded here, such as a customer or regulator requiring it.

## 5. High-Level Architecture

Request flow, as requested:

```text
User
 → Cloudflare DNS
 → Cloudflare CDN / WAF / DDoS (TLS terminated at the edge)
 → Cloudflare Tunnel  (outbound connection from the VM; Hetzner firewall allows no inbound web traffic)
 → Hetzner VM / private network   [Stage 5+: Hetzner Load Balancer in front of several nodes]
 → Ingress (Caddy or Traefik on Compose; Traefik on k3s)
 → web (Next.js) / api (NestJS) / worker (pg-boss)
 → PgBouncer → PostgreSQL 18  (private network only)
 → Cloudflare R2 for uploaded files and backups (S3 API, over HTTPS)
```

Design principles: every public byte enters through Cloudflare; the origin has no publicly reachable web port; the database has no public IP route; stateless services are replaceable from images; state (Postgres, R2) is the only thing that needs backups.

**Fallback if Tunnel is rejected:** the origin accepts 443 only from Cloudflare's published IP ranges (the Cloudflare provider has an `ip_ranges` data source, present in v5.28.1 **[V]**) plus Authenticated Origin Pulls, with a Cloudflare Origin CA certificate. Same architecture, slightly larger attack surface (a public port exists).

### 5.1 Minimal-resource baseline (owner recommendation, 2026-11-06)

The owner's recommendation is the **default starting point** and is adopted, with the clarifications below.

| Owner recommendation | Adopted as | Clarification |
| -------------------- | ---------- | ------------- |
| **Cloudflare Free:** frontend hosting, DNS and CDN, SSL, basic security | Yes, from Stage 1 | Frontend hosting is subject to the spike below. DNS, CDN, SSL, WAF and DDoS on Free are verified (§7.2) |
| **Hetzner paid compute:** one small VM, Docker, backend APIs, PostgreSQL when required | Yes, from Stage 1 | One VM with Docker Compose running `api`, `worker`, PostgreSQL and `cloudflared`. "When required" means Postgres sits on the same VM until a signal in §19 moves it (Stage 3) |
| **Free software:** Terraform, GitHub Actions (free allowances), Docker | Yes, from Stage 1 | GitHub Actions quotas for a private repo are **[U]**: verify before relying on them |
| **Free software:** k3s | **Deferred to Stage 4** | The software is free but a control plane costs RAM and operator time; it does not belong on a 1–2 GB VM |
| **Free software:** Prometheus and Grafana | **Deferred to Stage 3** | Free licence, not free resources (about 1–2 GB RAM estimate **[U]**). Stage 1–2 uses an external uptime check, error tracking and shipped logs (§16.1) |

**Frontend on Cloudflare: a spike is needed, not an assumption.** The web app (`frontend/web`) is not a static site: `next.config.ts` builds with `output: 'standalone'` (a Node server), rewrites `/api/*` to the backend so the browser only ever talks to one origin (session cookies and the backend Origin check depend on that), sets security headers there, and `lib/session.ts` plus the login and change-password pages use server-side features. Two ways to put it on Cloudflare:

1. **Next.js on Workers via the OpenNext adapter** (Pages is not the target for Next.js SSR **[U]**; re-check Cloudflare's current guidance). `/api/*` must still reach the VM through a Worker route or rewrite, keeping one public origin. Risks to test: the Free plan's 10 ms CPU per invocation and 100,000 requests/day **[V]** may be tight for server rendering; rewrites, headers and `next/headers` behaviour must be verified on the adapter.
2. **Static export** (`output: 'export'`): only possible if all server-side features are removed from the web app, which contradicts the current design and is not recommended without an ADR.

**Effect on resources.** Moving the web app off the VM saves about the memory of one Node process (estimate 150–300 MB **[U]**), which is what makes the 1 GB CPX02 (Scenario A1) more plausible. **Until the spike passes, keep the web container on the VM** (the cost figures in §18 assume this) and treat Cloudflare-hosted frontend as an optimisation.

Minimal Stage 1 with the frontend on Cloudflare (target if the spike passes):

```mermaid
flowchart LR
  user(["Users"]) --> cf["Cloudflare Free: DNS, CDN, WAF, TLS"]
  cf --> fe["Frontend on Cloudflare (Workers, spike)"]
  cf -->|/api/*| tun["Tunnel"]
  fe -->|/api/*| tun
  subgraph vm["One small Hetzner VM (Docker Compose)"]
    cfd["cloudflared"] --> api["api"]
    api --> pg[("PostgreSQL 18")]
    wrk["worker"] --> pg
  end
  tun --- cfd
  pg -->|encrypted backups| r2[("R2")]
```

## 6. Mermaid Architecture Diagram

Target architecture at **Stage 4–6**. At Stages 1–3 the "k3s cluster" box is a single Docker Compose host and there is no replica or load balancer (see the Stage 1 diagram in §19).

```mermaid
flowchart TB
  user(["Users"])

  subgraph CF["Cloudflare - edge (Free plan)"]
    dns["DNS"]
    edge["CDN, WAF, DDoS, TLS"]
    tun["Tunnel endpoint"]
    r2[("R2 buckets: uploads, backups, tf state")]
  end

  subgraph HZ["Hetzner Cloud project (one per environment)"]
    fw["Cloud Firewall: no inbound web ports"]
    lb["Load Balancer (Stage 5+, optional with Tunnel)"]
    subgraph NET["Private network"]
      subgraph K8S["Kubernetes: k3s (Stage 4+) or Docker Compose (Stages 1-3)"]
        cfd["cloudflared"]
        ing["Ingress"]
        web["web - Next.js"]
        api["api - NestJS"]
        wrk["worker - pg-boss"]
        obs["Prometheus, Grafana, Loki, OTel Collector"]
      end
      subgraph DBN["Database VMs"]
        pgb["PgBouncer"]
        pg[("PostgreSQL 18 primary")]
        pgr[("Replica - Stage 6")]
      end
      vol[("Hetzner Volume")]
    end
    sb[("Storage Box: second backup copy")]
  end

  subgraph IAC["IaC and CI/CD - GitHub"]
    gh["GitHub Actions"]
    tf["Terraform"]
    ans["Ansible"]
    helm["Helm or Compose deploy"]
    ghcr["GHCR images"]
  end

  user --> dns --> edge --> tun
  cfd -->|outbound tunnel| tun
  cfd --> ing
  ing --> web
  ing --> api
  web --> api
  api --> pgb
  wrk --> pgb
  pgb --> pg
  pg -. streaming replication .-> pgr
  pg --- vol
  api -->|S3 API| r2
  pg -->|encrypted WAL and base backups| r2
  pg -->|encrypted base backups| sb
  api -. metrics, logs, traces .-> obs
  lb -.-> ing

  gh --> tf
  gh --> ans
  gh --> helm
  gh --> ghcr
  tf -. provisions .-> CF
  tf -. provisions .-> HZ
  ans -. configures VMs .-> NET
  helm -. deploys .-> K8S
  ghcr -. images pulled .-> K8S

  classDef cloudflare fill:#fde7c8,stroke:#c4691f,color:#1b1b1b
  classDef hetzner fill:#f8d0d0,stroke:#b00020,color:#1b1b1b
  classDef kube fill:#d6e6ff,stroke:#2457a6,color:#1b1b1b
  classDef app fill:#d8f0d8,stroke:#2e7d32,color:#1b1b1b
  classDef data fill:#efe0f7,stroke:#6a1b9a,color:#1b1b1b
  classDef iac fill:#e6e6e6,stroke:#555555,color:#1b1b1b
  class dns,edge,tun cloudflare
  class fw,lb,sb,vol hetzner
  class cfd,ing,obs kube
  class web,api,wrk app
  class pg,pgr,pgb,r2 data
  class gh,tf,ans,helm,ghcr iac
```

Colour key: orange = Cloudflare, red = Hetzner, blue = Kubernetes/platform, green = applications, purple = data, grey = IaC/CI/CD.

## 7. Cloudflare Architecture

### 7.1 Responsibilities

| Capability | Used for | Plan |
| ---------- | -------- | ---- |
| DNS | Authoritative DNS for the zone; records managed in Terraform | Free |
| CDN / cache | Static assets (`/_next/static`, images); API responses are not cached | Free |
| TLS | Universal SSL at the edge; "Full (strict)" to the origin | Free |
| WAF | Free Managed Ruleset plus custom rules | Free **[V]** |
| DDoS | Unmetered DDoS protection on every plan **[V]** | Free |
| Rate limiting | 1 rule on Free (IP-only, 10 s period and timeout) **[V]**; the application also rate-limits per account (already built, `backend/src/platform/http/rate-limits.ts`) | Free |
| Tunnel | Outbound-only origin connectivity, no public origin port | Believed free **[U]** |
| R2 | Uploaded documents, backup repository, Terraform state | Usage-based |
| Pages / Workers | Optional static marketing or edge logic | Free tiers |

### 7.2 Free vs paid, verified limits

| Item | Free | Paid |
| ---- | ---- | ---- |
| Plan price | $0 | Pro $25/mo monthly or $20/mo annual; Business $250 / $200 **[V]** |
| Custom rules (WAF) | 70 | Pro 225, Business 450 **[V]** |
| Rate-limit rules | 1 | Higher; timeouts up to 1 h (Pro), 1 day (Business) **[V]** |
| Pages builds | 500/month, 1 concurrent; 20,000 files per site; 25 MiB per file; 100 custom domains per project **[V]** | Pro 5,000 builds; 100,000 files |
| Workers | 100,000 requests/day, 10 ms CPU per invocation **[V]** | $5/month minimum: 10 M requests + 30 M CPU-ms included, then $0.30 per M requests and $0.02 per M CPU-ms **[V]**. No egress or bandwidth charge. Static asset requests free |
| R2 | 10 GB-month, 1 M Class A, 10 M Class B ops, free egress **[V]** | Standard $0.015/GB-month; Class A $4.50 per M; Class B $0.36 per M; Infrequent Access $0.01/GB-month with $0.01/GB retrieval and 30-day minimum **[V]** |

Not verified **[U]**: whether Tunnel and Zero Trust Access are free at our usage; proxied wildcard DNS records on the Free plan (needed for `*.tenant` subdomains); Cloudflare for SaaS (custom tenant domains, Phase 2) pricing; the request-body size limit on the Free plan (relevant to large file uploads: prefer direct-to-R2 signed uploads); Cloudflare points of presence near Pakistan.

### 7.3 Zone design

One zone for the product domain (not purchased yet). Records: apex (marketing), `*.` wildcard for institution portals, `admin.` (platform-admin app on its own origin), `api.`, `staging.` and `*.staging.` for staging, plus an email-sending subdomain with SPF/DKIM/DMARC. A separate registrable domain for user-uploaded file downloads (`cloud.md` requirement). Reserved tenant slugs are enforced by the application.

### 7.4 Rules

- WAF: enable the Free Managed Ruleset; custom rules to block obviously unused paths and countries only if a data-driven reason exists (do not geo-block Pakistan users).
- Cache: cache static assets; bypass cache for `/api/*` (the web app's proxy path) and `/v1/*`, `/login*`, and anything with a session cookie.
- TLS: Full (strict), minimum TLS 1.2, HSTS, automatic HTTPS rewrites.
- Client IP for rate limits (app requirement, 2026-11-07): the web app must run with `CLIENT_IP_HEADER=cf-connecting-ip` (it refuses to start in production without it) and the API with `TRUSTED_PROXIES` set to the web app's address only. This is safe only while the origin accepts traffic solely from Cloudflare (Tunnel, or the fallback's Cloudflare-IP firewall rule in §10.2); a directly reachable origin would let visitors forge the header.
- Staging: protect with Cloudflare Access (free allowance **[U]**) or HTTP basic auth at the origin so it is never public.

### 7.5 Pages and Workers: when they fit

The owner prefers Cloudflare for frontend hosting (§5.1). The facts that decide it: Edura's web app is Next.js 16 built as a standalone Node server with an `/api/*` rewrite and server-side session code, so it is **not** a static site. Hosting it on Cloudflare means the OpenNext adapter on Workers and a one-origin routing design, to be proven in a spike (§5.1). Until then it runs as a container on the Hetzner VM with the CDN caching static assets. Cloudflare's current guidance on Pages versus Workers for new Next.js projects must be re-checked **[U]**. A purely static marketing page can go on Pages at no cost whenever wanted, independent of the backend.

## 8. Hetzner Architecture

### 8.1 Verified catalogue (excl. VAT, 2026-11-06 **[V]** unless noted)

| Type | vCPU / RAM / NVMe | EU monthly (included traffic 20 TB unless noted) | Notes |
| ---- | ----------------- | ------------------------------------------------ | ----- |
| CPX02 | 1 / 1 GB / 20 GB | €6.49 (SIN €7.99, 0.5 TB) | Entry point; too small for Postgres + API + web together under load |
| CPX12 | 1 / 2 GB / 40 GB | €11.99 (SIN €15.99, 0.5 TB) | Realistic minimum single-VM Stage 1 |
| CPX22 | 2 / 4 GB / 80 GB | €19.99 (SIN €26.99, 1 TB) | Recommended production Stage 2–3 node |
| CPX32 | 4 / 8 GB / 160 GB | €35.99 (SIN €49.49, 2 TB) | Database VM or larger node |
| CPX42 | 8 / 16 GB / 320 GB | €69.99 (SIN €93.99, 3 TB) | |
| CX23 / CX33 / CX43 (Cost-Optimized x86) | 2/4/40, 4/8/80, 8/16/160 | €5.99 / €8.99 / €16.49 | **Shown "currently unavailable"** on 2026-11-06; secondary sources report all CX/CAX unavailable since early September and a capacity notice open since June 26 |
| CAX11 / CAX21 / CAX31 (Arm) | 2/4/40, 4/8/80, 8/16/160 | €6.49 / €10.99 / €21.49 | Same unavailability; Node.js and PostgreSQL both run on Arm, so adopt if they return |
| CCX13 (dedicated vCPU) | 2 / 8 GB / 80 GB | €43.49 | Only if sustained CPU or noisy neighbours are measured |
| US (CPX11/21/31) | 2/2, 3/4, 4/8 | €17.99 / €32.49 / €62.99 | Poor value for a Pakistan audience |

Other verified or reported charges:

| Item | Price | Status |
| ---- | ----- | ------ |
| Primary IPv4 | €0.50/month (or $0.60), €0.0008/hour **[V]** | IPv6 free **[V]**. Hetzner's plan pages are inconsistent on whether the server price already includes IPv4 (one says "incl. IPv4", secondary sources say excl.). **Budget +€0.50 per server.** |
| Backups (VM-level) | 20% of the server price, 7 slots **[V]** (billing FAQ) | Crash-consistent images, **not** a substitute for database backups |
| Snapshots | per GB-month on compressed size **[V]**; rate about €0.011–0.012/GB **[U]** | |
| Volumes | about €0.052/GB-month **[U]** (secondary sources after April 2026; an older official snippet showed €0.044) | Read the live price in the console before budgeting |
| Load Balancer | LB11 €7.49 (25 targets, 5 services, 1 TB), LB21 €21.49, LB31 €42.99 **[V]** | Per-location included traffic mapping on the page is ambiguous |
| Extra traffic | about €1.00 per TB beyond the allowance, outgoing only, billed in 100 MB blocks **[V]** (page wording on units is unclear) | EU 20 TB is far above our need; Singapore allowances are small |
| Storage Box (second backup copy) | BX11 1 TB €3.20, BX21 5 TB €10.90; unlimited traffic; 10 snapshots on BX11; supports Borg, restic, rclone, rsync, SFTP **[V]** | |
| Private networks, stateful firewalls | no extra cost **[V]** | |
| Billing rules | Hourly, rounded up; **monthly price is a cap**; a powered-off server is still billed until deleted **[V]** | Staging must be deleted, not stopped, to stop charges |

### 8.2 Layout

- **One Hetzner Cloud Project per environment** (staging, production) so API tokens, servers and firewalls are isolated by construction. Development stays local.
- **Location:** EU (NBG1 or HEL1, FSN1 for the smallest types) by default because of price and traffic allowance; Singapore (SIN1) is the latency candidate and must be decided by measurement (§21.2).
- **Spread:** from Stage 5, use a placement group so nodes land on different hosts.
- **Protection:** enable delete and rebuild protection on production servers and volumes (provider attributes exist; confirm names in the provider docs when writing Terraform **[U]**).
- **Images:** Debian or Ubuntu LTS, pinned by Terraform data source, rebuilt rather than patched in place once Stage 5 is reached.

## 9. Kubernetes Strategy

### 9.1 Do we need it?

Not now. Edura is a modular monolith (ADR-0001): one API, one worker, one web app. Docker Compose on one or two VMs runs that comfortably. Kubernetes adds control-plane RAM, upgrade work, networking and security surface that a solo developer must operate. Adopt it only when the Stage 4 signals in §19 appear.

### 9.2 Distribution comparison

| Criterion | k3s | RKE2 | Upstream kubeadm / hand-built |
| --------- | --- | ---- | ----------------------------- |
| Operational complexity | Lowest: single binary, simple install | Medium | Highest |
| Footprint | Smallest | Larger | Largest |
| HA | Embedded etcd, **≥ 3 server nodes, odd number** **[V]** | Embedded etcd | Manual etcd |
| Security posture | Reasonable defaults; `--secrets-encryption`; hardening is on you | "Hardened by default", CIS profile (`profile: cis`) enforces restricted Pod Security and network policies **[V]**; needs host sysctl and `etcd` user **[V]** | Entirely manual |
| Hetzner integration | Hetzner Cloud Controller Manager (v1.39.3) and CSI driver (v2.24.1) exist **[V]**; Hetzner LB and volumes then work from Kubernetes | Same | Same |
| Release currency | v1.37.2+k3s1 (2026-11-03) **[V]** | v1.37.1+rke2r1 (2026-09-30) **[V]** | n/a |

**Recommendation: k3s**, with the RKE2 CIS profile as the planned alternative if a customer, auditor or regulator needs a hardened baseline. They share the same upstream lineage, so moving between them is a rebuild of the cluster, not of the applications. A community "kube-hetzner" Terraform module exists but its status was not verified **[U]**; evaluate it, but prefer our own small Terraform + Ansible so we understand every piece.

### 9.3 Target cluster shapes

| Stage | Shape | Approx. size |
| ----- | ----- | ------------ |
| 4 | **1 k3s server + 1 agent**, or a single combined node, databases **outside** the cluster | CPX22 ×2 |
| 5 | Still one server (SQLite/etcd datastore backed up) plus 2+ agents behind Tunnel replicas or a Load Balancer | CPX22 ×3 |
| 6 | **3 server nodes (embedded etcd)** that also schedule workloads at small scale, plus agents as needed; scheduled etcd snapshots off-cluster | CPX22 ×3 + agents |

Components: Traefik (bundled) or ingress-nginx for ingress; cert-manager only if not using Cloudflare Origin CA / Tunnel; Hetzner CCM and CSI; `cloudflared` as a 2-replica Deployment; Helm for all apps; metrics via the observability stack (§16). Flux or Argo CD (GitOps) is optional and not needed while Helm is run from CI.

### 9.4 Databases on Kubernetes?

**No, not initially.** Keep PostgreSQL on dedicated VMs even after k3s arrives; node loss and volume attachment semantics are an avoidable risk for the one component that cannot be recreated. Revisit with an operator such as CloudNativePG **[U]** only after restore drills on VMs are routine and there is a reason (for example many tenant databases).

## 10. Networking Architecture

### 10.1 Layout

| Network | Purpose | CIDR (proposed, not allocated) |
| ------- | ------- | ------------------------------ |
| Staging private network | One per Hetzner project | `10.10.0.0/16`, subnet `10.10.1.0/24` |
| Production private network | One per Hetzner project | `10.20.0.0/16`, subnets: `10.20.1.0/24` app, `10.20.2.0/24` data, `10.20.3.0/24` ops |
| k3s pod / service CIDRs (Stage 4+) | Must not overlap the above | `10.42.0.0/16` / `10.43.0.0/16` (k3s defaults) |

Hetzner private networks isolate traffic at L3 but I did not verify they encrypt it **[U]**. Treat the private network as untrusted for sensitive traffic: TLS to PostgreSQL, and WireGuard as the k3s flannel backend for inter-node pod traffic (verify flag availability when implementing).

### 10.2 Firewall design (Hetzner Cloud Firewall, stateful, managed in Terraform)

| Rule | Direction | Source/Dest | Ports | Why |
| ---- | --------- | ----------- | ----- | --- |
| Web | inbound | **none** (Tunnel mode) | none | Cloudflare Tunnel is outbound-only |
| Web (fallback mode) | inbound | Cloudflare IP ranges only | 443 | If Tunnel is rejected |
| SSH | inbound | Admin IPs only, **or none** with SSH through Tunnel/Access | 22 | Key-only authentication |
| ICMP | inbound | admin IPs | ping | Diagnostics |
| PostgreSQL | inbound on DB VM | App subnet only | 5432 (6432 for PgBouncer) | Never public |
| k3s (Stage 4+) | inbound between nodes | Cluster nodes | 6443, 10250, 8472/udp or 51820/udp, 2379-2380 (servers) | Control plane and overlay |
| Everything else | inbound | deny | | Default deny |
| Egress | outbound | allow | | Needed for updates, R2, GHCR, tunnel; tighten later if useful |

### 10.3 Ingress, TLS, internal communication

- **TLS:** terminated at Cloudflare (Universal SSL). Edge to origin is also encrypted: the Tunnel is encrypted; fallback mode uses a Cloudflare Origin CA certificate with Full (strict). Inside the private network: TLS to Postgres (`sslmode=verify-full`); HTTP between pods in the same node/namespace is acceptable at Stage 4, mTLS/mesh is **not** introduced until a requirement appears.
- **Ingress:** Compose: Caddy (or Traefik) routes `web`, `api`, `admin` by host. k3s: Traefik Ingress with host rules; `NetworkPolicy` default-deny per namespace.
- **Service communication:** `web` → `api` over the internal address only; the browser talks to the public `api.` host. `worker` and `api` use separate database roles (the repo already separates `app_runtime`, `app_platform`, `app_migrator`).
- **Database connectivity:** application → PgBouncer (transaction mode; compatible with the repo's transaction-local `SET LOCAL` tenancy context) → PostgreSQL. No public listener; `pg_hba.conf` restricts to the app subnet.
- **Egress to R2:** HTTPS to the R2 S3 endpoint with a scoped token per environment.

### 10.4 Pakistan latency note

Cloudflare's cache helps static assets only. API calls travel to the origin, so round-trip time to Germany/Finland versus Singapore will shape perceived speed. Measure from Karachi, Lahore and Islamabad networks (for example `curl -w` timings, or a short WebPageTest/ping test) before choosing the location. This is an unresolved decision (§21.2).

## 11. Database Architecture

### 11.1 Options compared

| Option | Cost | Ops burden | Recovery | Verdict |
| ------ | ---- | ---------- | -------- | ------- |
| **A. PostgreSQL in Docker on the app VM** (Stage 1–2) | Lowest: no extra VM | Low to start; shared fate with the app | Depends entirely on our WAL/base backups | **Start here**, with encrypted off-host backups from day one |
| **B. Dedicated PostgreSQL VM** (Stage 3+) | One VM (CPX12–CPX32) | Moderate: patching, tuning, backups | Same, but app rebuilds do not touch data | **Move here at first growth signal** |
| C. PostgreSQL on Kubernetes (operator) | Same VMs, more complexity | High | Operator-managed | Not before Stage 6 |
| D. External managed PostgreSQL (for example Neon, ADR-0006) | Recurring usage fee; Neon Launch $0.106/CU-hour, $0.35/GB-month, up to 7-day PITR **[U]**, quoted in `cloud.md` on 2026-11-05 | Lowest | Provider PITR | **Fallback** if self-managed backups prove too burdensome or a customer needs it |

### 11.2 Recommended design

- **PostgreSQL 18** (matches ADR-0002), 64-bit Linux, data on the VM's NVMe at Stage 1–2; a **Hetzner Volume** is added when data outgrows the local disk or to allow detach/reattach after VM loss (volumes are per-location; a volume protects against VM rebuilds, not against loss of the location).
- **Backups:** WAL archiving plus periodic base backups via **pgBackRest** or **WAL-G** (decide in implementation; both are standard), encrypted client-side, repository on R2 (primary, off Hetzner) plus a second copy on a Hetzner Storage Box (§17).
- **PgBouncer** in transaction mode from Stage 2 or whenever connections exceed what Postgres should hold.
- **Replication (Stage 6):** one streaming replica on a second VM; manual, rehearsed failover first; automated failover (Patroni or an operator) only if the RTO demands it. A replica is **not** a backup.
- **Roles:** reuse the existing `app_migrator` / `app_runtime` / `app_platform` separation. The API never receives migrator, admin or platform credentials in production.
- **Monitoring:** `postgres_exporter`, WAL archiving lag, replication lag, connection count, disk, long transactions, backup age (§16).
- **Redis:** not required (ADR-0002). If needed later, run Valkey/Redis as a container on the app node, not internet-facing, no persistence unless the use case demands it.
- **Future databases:** the architecture assumes new stores arrive as private-network VMs or containers behind the same firewall and backup rules; add them only through an ADR.

### 11.3 Honest warning

Self-hosting the database removes a monthly managed-database fee and **moves its operational responsibility to us**. Do not store real student data until: a base backup and WAL archive run unattended, a full restore into a clean VM has been executed and timed, and a backup-age alert has fired in a test. If that discipline cannot be maintained, choose option D.

## 12. Infrastructure as Code

### 12.1 Who manages what

Terraform is primary but **not** universal. One tool per layer:

| Layer | Tool | Notes |
| ----- | ---- | ----- |
| Cloud resources: Hetzner servers, networks, firewalls, volumes, load balancers, SSH keys, primary IPs, placement groups | **Terraform** (`hcloud`) | |
| Cloudflare: zone settings, DNS records, rulesets/WAF, R2 buckets, tunnels, Access, Pages projects | **Terraform** (`cloudflare`) | Secrets generated by Terraform land in state (§12.5) |
| First-boot minimum (SSH hardening, user) | cloud-init via Terraform `user_data` | Keep tiny |
| OS and service configuration: packages, Docker, unattended-upgrades, PostgreSQL install and config, PgBouncer, `cloudflared`, k3s install | **Ansible** | Idempotent roles; run from CI or the laptop |
| Application releases: Compose stack (Stages 1–3) | **GitHub Actions** deploy job | Images tagged by commit SHA |
| Kubernetes applications (Stage 4+) | **Helm**, run from GitHub Actions | |
| Database schema, roles | **Drizzle migrations** and the repo's `migrate.js` (existing) | Not Terraform |
| Secret values | **SOPS + age**, GitHub environment secrets | Not committed in clear |
| Observability dashboards and alert rules | Files in git (Helm values, Grafana JSON), applied by Helm | Not Terraform |

### 12.2 Provider capabilities verified (2026-11-06)

- **`hetznercloud/hcloud` v1.70.2 [V]:** resources include `hcloud_server`, `hcloud_network`, `hcloud_network_subnet`, `hcloud_firewall`, `hcloud_firewall_attachment`, `hcloud_volume`, `hcloud_volume_attachment`, `hcloud_load_balancer` (+ service/target/network), `hcloud_primary_ip`, `hcloud_floating_ip`, `hcloud_placement_group`, `hcloud_ssh_key`, `hcloud_snapshot`, `hcloud_storage_box` and snapshots. Authentication via an API token per project.
- **`cloudflare/cloudflare` v5.28.1 [V]:** `cloudflare_zone`, `cloudflare_zone_setting`, `cloudflare_dns_record`, `cloudflare_ruleset`, `cloudflare_r2_bucket` (+ CORS, lifecycle, lock), `cloudflare_pages_project`, `cloudflare_workers_script`, `cloudflare_zero_trust_tunnel_cloudflared` (+ config, route), `cloudflare_zero_trust_access_application`, and the `cloudflare_ip_ranges` data source. Authentication via a scoped API token. **v5 is a major rewrite of v4** with renamed resources and breaking changes: pin the exact version, read the upgrade guide **[U]**, and review every plan.

### 12.3 Repository layout (proposed, **not created**; single monorepo, no extra repos)

```text
infra/
  bootstrap/          one-time: R2 state bucket + tokens (local state, documented, run once by hand)
  modules/
    hetzner-vm/       server + primary IP + firewall attachment + volume (optional)
    hetzner-network/  network, subnets, firewall rule sets
    cloudflare-edge/  zone settings, rulesets, DNS, tunnel
    r2-bucket/        bucket + lifecycle + CORS
  envs/
    staging/          main.tf, variables, backend config
    production/
  ansible/            roles and inventories generated from Terraform outputs
```

Modules are small and created only when a second use appears; Stage 1 may start with plain files in `envs/`.

### 12.4 Environments and state

- **Separate state per environment**, separate backend keys, and separate provider tokens. No Terraform workspaces for environment separation.
- **Remote state:** Cloudflare R2 through Terraform's S3 backend. Facts: R2 supports `PutObject` with `If-None-Match`/`If-Match` atomically **[V]**, and the S3 backend supports native locking with `use_lockfile = true` and a `<key>.tflock` object **[V]**; HashiCorp tests only against Amazon S3 and treats S3-compatible stores as best effort **[V]**. So **test locking on a throwaway bucket before trusting it**. **R2 does not support object versioning [V]** (the S3 versioning calls are unimplemented), so state history is not kept automatically: add a CI step that copies the state file to a second bucket (or a Storage Box) after every apply.
- **Locking fallback:** GitHub Actions `concurrency` groups serialize applies so two runs never overlap, even if bucket locking proves unreliable.
- **Alternative backends** to evaluate if R2 fails the test: HCP Terraform free tier **[U]**, or a GitLab/PostgreSQL backend. Decide before the first apply.

### 12.5 State security

State files contain every attribute Terraform sees, including tunnel secrets and any `random_password` outputs. Therefore: private bucket, a dedicated R2 token limited to that bucket, no public access, access limited to CI and the owner, and avoid putting application secrets into Terraform at all (generate them outside and inject via SOPS/GitHub secrets). Terraform does not encrypt state itself; OpenTofu does (§12.8).

### 12.6 Secrets management

| Secret type | Where it lives |
| ----------- | -------------- |
| Provider API tokens (Hetzner, Cloudflare) | GitHub **environment** secrets (`staging`, `production`); production requires reviewer approval. No OIDC federation exists for these providers, so tokens are long-lived: rotate quarterly and scope minimally |
| Application runtime secrets (`APP_ENCRYPTION_KEY`, DB passwords) | SOPS-encrypted files in git (age key held by the owner and in CI), decrypted by Ansible/Helm at deploy into root-only files or Docker/Kubernetes secrets |
| Backup encryption key | Stored offline and in a password manager, **separately** from the infrastructure it protects |
| Local development | `.env`, fake values (existing rule) |
| Secret scanning | GitHub push protection on |

A managed secret store (Vault/OpenBao, cloud KMS) is a later decision, not a Stage 1–4 need.

### 12.7 Change review and workflow

1. Pull request changes `infra/`: CI runs `terraform fmt -check`, `validate`, a linter (tflint) and an IaC security scan (Trivy config or Checkov **[U]**), then `terraform plan` and posts the plan to the PR.
2. Owner reviews the plan; no merge without owner approval (standing rule).
3. Merge to `main` triggers `apply` of the **saved plan file** in a protected `production` environment (manual approval); staging may auto-apply.
4. Scheduled weekly `plan -detailed-exitcode` detects drift and opens an issue.
5. Production safety: `prevent_destroy` on database server and volume, Hetzner delete protection, and a rule that a plan containing a destroy or replace of a stateful resource is never applied without an explicit second look.

### 12.8 Terraform versus OpenTofu

Terraform v1.17.1 is current; OpenTofu v1.13.9 is a compatible fork with native state encryption **[V]**. The requirement says Terraform is primary, so Terraform is the default. Because providers are the same and the HCL is compatible, keeping the code free of Terraform-only features keeps OpenTofu available. Treat the choice as reversible and revisit it once, at the start of implementation (§21.2).

### 12.9 Helm and Ansible: evaluated

- **Ansible: yes, from Stage 1.** A VM that is configured by hand is a pet; roles for base hardening, Docker, PostgreSQL, PgBouncer and `cloudflared` make rebuilds a command.
- **Helm: Stage 4+ only.** Compose files are enough before that.
- **GitHub Actions: yes**, already in use for CI.

## 13. CI/CD Architecture

Current state: `.github/workflows/ci.yml` runs on pull requests and pushes to `main` (lint, typecheck, Drizzle drift check, tests against `postgres:18`, build, production dependency audit) and holds no secrets. Nothing deploys.

Target pipelines, **to be built only after the owner approves hosting**:

```text
Pull request  : existing CI + terraform fmt/validate/plan (infra/ changes) + image build (no push)
main          : CI → build image (tag = commit SHA) → push to GHCR → deploy to staging → smoke tests
production    : manual approval in protected environment → backup check → run migrations (expand/contract)
                → rolling restart → /readyz health check → automatic rollback to previous tag on failure
infra/        : plan on PR → apply saved plan after approval (§12.7)
```

- **Deploy mechanism, Stages 1–3:** GitHub Actions connects to the VM and runs `docker compose pull && docker compose up -d` using a **restricted deploy key** (forced command, no shell). Because SSH is closed to the world, the connection goes through Cloudflare Tunnel/Access (free allowance **[U]**) or a short-lived firewall rule opened by the job; choose in implementation (§21.2).
- **Deploy mechanism, Stage 4+:** `helm upgrade --install` from the job using a scoped kubeconfig/ServiceAccount, reaching the API server over a private path (Tunnel, WireGuard or a self-hosted runner on the private network).
- **Images:** built once, promoted unchanged from staging to production; pinned base images; scanned (Trivy **[U]**); SBOM generated; signing (cosign) from Stage 5.
- **Migrations:** the existing `migrate` step (`bootstrap` then migrate) runs as a one-shot job before new containers start; migrations are expand/contract so rollback never needs a down-migration (`cloud.md` D7).
- **Production never deploys without approval.**

## 14. Security Architecture

Security is part of Stage 1. Each control below has an owner (the layer that enforces it) and a phase.

| Area | Control | Phase |
| ---- | ------- | ----- |
| SSH | Key-only (`PasswordAuthentication no`, `PermitRootLogin no`), ed25519 keys, one named user, keys via Terraform `hcloud_ssh_key` plus Ansible; port 22 limited to admin IPs or closed behind Tunnel/Access; `fail2ban` optional | 1 |
| Least privilege | Separate Hetzner project and API token per environment; Cloudflare tokens scoped per zone and permission; GitHub production environment with approval; deploy key can only run the deploy command; separate DB roles per workload (already built) | 1 |
| Cloudflare WAF | Free Managed Ruleset on; custom rules for admin paths and abusive patterns; application-level rate limits kept (edge Free tier gives one rule) | 1 |
| Private networking | DB and internal services only on the private network; no public DB listener | 1 |
| Firewalls | Hetzner Cloud Firewall default-deny inbound (§10.2); host firewall (`nftables`/`ufw`) as second layer | 1 |
| OS hygiene | Unattended security updates, minimal packages, time sync, auditd optional, regular reboot window | 1 |
| Containers | Non-root, read-only root filesystem, dropped capabilities, no privileged mode, pinned and scanned images, no secrets baked into images | 1 |
| TLS | Edge TLS 1.2+ (1.3 preferred), Full (strict), HSTS; Postgres `sslmode=verify-full`; expiry alerts | 1 |
| Secrets | §12.6; rotation quarterly and on staff change; never in Terraform variables files committed to git | 1 |
| Database access | Private network only, `pg_hba.conf` allow-list, least-privilege roles, row-level security (existing), admin access via SSH tunnel with audit trail | 1 |
| Backups | Client-side encrypted; write-only credentials for the writer; key stored separately; second copy on a different account/provider; restore tested | 1 |
| Kubernetes (Stage 4+) | RBAC least privilege; Pod Security Admission `restricted` for app namespaces (RKE2's CIS profile enforces this by default **[V]**; on k3s we set it); default-deny `NetworkPolicy`; Kubernetes secrets encryption at rest (`--secrets-encryption` **[V]**); API server not public; disable service-account token automounting; audit policy enabled (RKE2 default is level None **[V]**) | 4 |
| Supply chain | dependency audit in CI (exists), pinned actions, image signing, SBOM | 1→5 |
| Detection | Alerts on login-failure spikes, repeated denied cross-tenant attempts, new SSH logins, firewall changes (Hetzner API audit via Terraform drift) | 2+ |
| Disaster recovery | §17; credential-compromise runbook; write-only backup credentials against a destructive actor | 1 |

Compliance statements are out of scope: this document makes no legal-compliance claims, and hosting student data in the EU for a Pakistani audience should get a legal check before launch (§21).

## 15. Environment Strategy

| Aspect | Development | Staging | Production |
| ------ | ----------- | ------- | ---------- |
| Where | Local machine (embedded PostgreSQL 18 or Docker Compose), the only active environment | Hetzner project `edura-staging` | Hetzner project `edura-prod` |
| Cost target | $0 | Minimal: CPX02/CPX12, created for rehearsals, **deleted when idle** (stopped servers are still billed) | Sized to signals (§19) |
| Data | Synthetic only | Synthetic only, never a copy of production | Real, encrypted backups |
| Deploy | `pnpm dev:*`, Compose | Automatic from `main` after CI (once approved) | Manual approval, rolling, auto-rollback |
| Config | `.env` fake values | GitHub `staging` environment secrets + SOPS | GitHub `production` environment secrets + SOPS, reviewer required |
| Network boundary | `127.0.0.1` only | Own private network, own firewall, behind Access/basic auth, own subdomain | Own private network, own firewall, public via Cloudflare only |
| Resource isolation | n/a | Separate Hetzner project, token, R2 buckets, DB, Tunnel | Same, never shared with staging |
| Backups | none | Nightly dump optional; used to rehearse restores | Continuous WAL + daily base, second copy, weekly automated restore test |
| Monitoring | pino logs to console | Uptime check and error tracking only | Full set in §16 |

Rules: credentials are never reused across environments; staging proves migrations and restores before production; any infrastructure change is applied to staging first.

## 16. Monitoring and Observability

### 16.1 Principle

Do not run a monitoring cluster before there is something to monitor. Stage-appropriate tooling:

| Stage | Metrics | Logs | Traces | Alerts | Uptime |
| ----- | ------- | ---- | ------ | ------ | ------ |
| 1–2 | Cloudflare analytics (free); `node_exporter` optional; Hetzner console graphs | JSON (pino) to stdout, shipped to a hosted free tier (for example Axiom, free tier **[U]**) or kept in Docker with rotation | None; error tracking (Sentry or GlitchTip) | Email/Telegram from uptime checker | External HTTP check on `/readyz` from outside Hetzner, free tier **[U]** |
| 3 | Prometheus + Grafana on the app VM with strict memory limits | Loki single binary or the hosted tier | OpenTelemetry SDK in the API, exported to a collector | Alertmanager | Same |
| 4–6 | `kube-prometheus-stack` (Prometheus, Grafana, Alertmanager) on a small dedicated node or the cluster, 15-day retention | Loki (single binary, filesystem or R2 storage) + Promtail/OTel agent | OTel Collector → Tempo (optional, only once tracing is used) | Alertmanager → email/chat | Second independent uptime checker |

### 16.2 Tool evaluation

| Tool | Role | Cost | Verdict |
| ---- | ---- | ---- | ------- |
| Prometheus | Metrics store | Free; RAM grows with series count | Yes, Stage 3+ |
| Grafana | Dashboards | Free | Yes, with Prometheus |
| Loki | Logs, label-indexed (cheap) | Free; storage on disk or R2 | Yes, Stage 4+; a hosted free tier is fine before |
| OpenTelemetry | **Vendor-neutral instrumentation and collector** | Free | **Adopt as the instrumentation standard now** (already in ADR-0002); switch the backend freely |
| Tempo / Jaeger | Traces | Free | Defer until a real tracing question exists |
| Managed APM | n/a | Expensive | **Avoid** |

Sizing is an estimate **[U]**: Prometheus + Grafana + Loki on a small cluster plausibly needs 1–2 GB RAM; confirm by measurement. Alert list (from `cloud.md` D5, kept): 5xx rate, p95 latency, queue depth and age, failed deliveries, DB connections/storage/replication lag, VM disk and memory, certificate expiry, **backup age and restore-test failure**, login-failure spikes, denied cross-tenant attempts, billing-run failures. Logs carry request, tenant and actor ids and never secrets or PII bodies; retention 30–90 days.

## 17. Backup and Disaster Recovery

### 17.1 Layers

| What | How | Where | Retention |
| ---- | --- | ----- | --------- |
| PostgreSQL WAL | Continuous archiving, `archive_timeout` tuned for RPO ≤ 15 min | R2 (private bucket, write-only credential for the archiver) | 7–14 days PITR |
| PostgreSQL base backups | pgBackRest or WAL-G, daily, client-side encrypted | R2 **and** Hetzner Storage Box (second copy) | 35 daily + 12 monthly (matches `cloud.md`) |
| Uploaded files (R2) | Lifecycle rules; evaluate R2 bucket locks **[U]** (a provider resource exists) because R2 has **no S3 object versioning or S3 Object Lock [V]** | R2 + periodic sync to Storage Box | 30 days for deletions |
| Terraform state | Copy after every apply | Second bucket | Last 50 versions |
| VM image | Terraform + Ansible rebuild (primary); Hetzner Backups 20% of server price **[V]** as a convenience only | Hetzner | 7 slots |
| Secrets and keys | Password manager and offline copy of age and backup keys | Owner | n/a |

R2 and the Storage Box are different vendors, so one account compromise or outage does not remove all copies. A Hetzner-only backup would not survive loss of the Hetzner account.

### 17.2 Encryption and access

Client-side encryption (pgBackRest repository encryption or WAL-G libsodium/OpenSSL **[U]**, choose at implementation), keys held outside the infrastructure, write-only bucket credentials on the database host, separate read credentials used only for restores.

### 17.3 Scenarios

| Scenario | Response | Target |
| -------- | -------- | ------ |
| VM lost | Terraform recreates it, Ansible configures it, restore latest base + WAL | RTO ≤ 4 h, RPO ≤ 15 min |
| Bad migration or human error | PITR into a **new** database, verify, repoint (never overwrite live data) | RTO ≤ 4 h |
| Hetzner location outage | Provision in another location from Terraform, restore from R2 | Longer RTO; accepted at pilot |
| Cloudflare outage | Tunnel and CDN unavailable; accept downtime or switch DNS to a fallback origin path (documented, not automated) | Accepted risk |
| Credential compromise | Rotate tokens (runbook), rebuild affected hosts | Hours |
| Destructive actor | Write-only credentials plus second-vendor copy | Hours |

### 17.4 Drills

Weekly automated restore into a throw-away database with row-count and checksum comparison; quarterly full rebuild of a VM from nothing and a single-tenant restore. Targets are only claims until a drill passes. Every runbook is executed in staging before it is trusted.

## 18. Cost Estimation

### 18.1 Rules and caveats

All Hetzner prices **[V]** 2026-11-06 excl. VAT; IPv4 budgeted at +€0.50 per server (worst case); backups at 20%; volumes at €0.052/GB-month **[U]**. USD at 1.16, PKR at 325. **Hetzner raised prices on 2026-04-01 and 2026-06-15 [V via secondary reports]; budget a 10–20% reserve for further changes.** Not included: domain (registrar price **[U]**), email provider, SMS/WhatsApp, payment fees, tax/VAT, a paid Cloudflare plan, the owner's time.

### 18.2 Component prices

| Component | Free | Paid | Usage-based |
| --------- | ---- | ---- | ----------- |
| Cloudflare DNS/CDN/WAF/DDoS/SSL | Yes | Pro $20–25/mo | none |
| Cloudflare Pages / Workers | Yes (limits §7.2) | Workers $5/mo | per request/CPU |
| Cloudflare R2 | 10 GB, 1 M A, 10 M B ops | n/a | $0.015/GB-month, ops, **$0 egress** |
| Hetzner VMs | no | €6.49–€69.99 (CPX) | hourly, capped monthly |
| Hetzner IPv4 | no | €0.50/month each | |
| Hetzner backups | no | 20% of server | |
| Hetzner volume | no | ≈ €0.052/GB-month **[U]** | |
| Hetzner Load Balancer | no | LB11 €7.49 | traffic beyond allowance |
| Hetzner extra traffic | 20 TB (EU) included | | ≈ €1/TB |
| Storage Box | no | BX11 €3.20 | |
| Kubernetes (k3s) | software free | **worker/server nodes are normal VM charges; no managed control-plane fee exists here** | |
| Monitoring | self-hosted free | needs RAM (§16) | |

### 18.3 Scenario A: initial startup, target $0–10/month

| Variant | Monthly | Verdict |
| ------- | ------- | ------- |
| **A1:** CPX02 (1 vCPU/1 GB) €6.49 + backups €1.30 + IPv4 €0.50 + R2 within free tier | **€8.29 ≈ $9.62 ≈ PKR 2,700** | Fits the target but only for a demo or pilot with a few users. **This is the owner's minimal baseline (§5.1)** and is only plausible if the frontend runs on Cloudflare (spike); 1 GB then holds API, worker, PostgreSQL and `cloudflared`. With the web container also on the VM there is no headroom |
| **A2 (recommended):** CPX12 (1 vCPU/2 GB) €11.99 + backups €2.40 + IPv4 €0.50 | **€14.89 ≈ $17.27 ≈ PKR 4,800** | **Does not fit $10.** It is the smallest setup I would trust with real data |
| **A3:** CX23 4 GB at €5.99 | ≈ €7.7 with backups and IPv4 | Best value but **unavailable** today; re-check each time |
| **A0:** nothing on Hetzner; local development only; optional static page on Pages | $0 | The current state |

Realistic: **$0** only while development stays local or for a static marketing page; **$10** buys one very small VM; trustworthy single-VM hosting is ≈ $17.

### 18.4 Scenario B: growing startup, target $10–50/month

| Item | Monthly |
| ---- | ------- |
| Production CPX22 (2 vCPU/4 GB) | €19.99 |
| Backups 20% | €4.00 |
| IPv4 (prod + staging) | €1.00 |
| Staging CPX02, **always on** (cheaper if deleted when idle) | €6.49 |
| 50 GB volume **[U]** | €2.60 |
| R2 (within 10 GB free tier) | €0 |
| Cloudflare Free | €0 |
| **Total** | **€34.08 ≈ $39.53 ≈ PKR 11,100** |

Alternative split (app CPX12 + database CPX12 + staging): **€36.97 ≈ $42.89**. Both fit $50. Adding Cloudflare Pro ($20–25) would push either over $50, and is not needed for security at this size.

### 18.5 Scenario C: production growth, target $50–150/month

| Item | C1: Docker on multiple VMs | C2: k3s, 3 nodes |
| ---- | -------------------------- | ---------------- |
| App nodes | 2 × CPX22 = €39.98 | 3 × CPX22 (control plane + workloads) = €59.97 |
| Database VM | CPX32 = €35.99 | CPX32 = €35.99 |
| DB backups (20%) | €7.20 | €7.20 |
| Volume 100 GB **[U]** | €5.20 | €5.20 |
| Staging CPX12 | €11.99 | €11.99 |
| IPv4 | €2.00 (4) | €2.50 (5) |
| Load Balancer LB11 | €7.49 | €0 (Tunnel replicas) / +€7.49 |
| R2 (modest usage) | ≈ €0–2 | ≈ €0–2 |
| **Total** | **€109.85 ≈ $127.43 ≈ PKR 35,700** | **€122.85 ≈ $142.51 ≈ PKR 39,900** (**€130.34 ≈ $151.19** with LB11) |

Realistic: C fits the budget for either shape, but only just for k3s, and **Cloudflare Pro, a database replica and monitoring on separate nodes will not all fit within $150**. A replica adds ≈ €36 (CPX32). With replica and monitoring node, expect **$180–220**. Kubernetes itself adds no fee; its cost is the extra nodes and operator time.

### 18.6 Reconciliation with `cloud.md`

`cloud.md` D1 estimated a pilot at PKR 20,000–35,000 (≈ $71–125) using managed PostgreSQL. This plan's pilot (A2/B ≈ $17–40) is cheaper **because the database is self-hosted**, and carries the operational risk in §11.3. The business-reality note in `cloud.md` still applies: at PKR 30 per student per month, PKR 4,800 of hosting needs about 160 students and PKR 11,100 about 370 students to be covered, before SMS, support and tax.

## 19. Scalability Roadmap

Move up a stage only when a **signal** appears, not on a calendar. Each step is reversible and uses the same container images.

| Stage | Shape | Introduce when (signals) | Rough monthly |
| ----- | ----- | ------------------------ | ------------- |
| 0 | Local only | Now | $0 |
| 1 | One Hetzner VM, Docker Compose, Postgres inside, Cloudflare Free + Tunnel, R2 backups; or static site on Pages | Owner approves hosting; first pilot institution | $10–17 |
| 2 | Same VM, add PgBouncer, staging VM, CI deploy, uptime and error tracking | First real users; need rehearsal of deploys and restores | $20–40 |
| 3 | **Separate DB VM**; second service split only if the monolith forces it (worker on its own VM) | CPU or RAM sustained > 60%; worker harms API latency; DB needs its own disk/RAM | $35–60 |
| 4 | **k3s** (1 server + agents), DB still on VMs | **Several independently deployed services**, need for rolling updates and bin-packing that Compose cannot give, or a second developer needing isolated environments | $60–110 |
| 5 | Multiple k3s nodes, Hetzner Load Balancer (or Tunnel replicas), Redis if needed | Availability goal 99.9%, node maintenance without downtime, shared rate limits or WebSocket fan-out need Redis (`cloud.md` D6) | $100–150 |
| 6 | **HA**: 3 k3s servers, PostgreSQL replica with rehearsed failover, full monitoring, regular DR drills | Paying customers with an availability commitment; read load slows the primary; RTO cannot be met by rebuild | $150–300 |
| 7 | **Multi-region** | A regulator/customer requirement or measured latency that a single region cannot fix; cross-region DB replication and traffic steering, **a large operational step** | $300+ |

Stage 1 diagram (the starting point):

```mermaid
flowchart LR
  user(["Users"]) --> cf["Cloudflare: DNS, CDN, WAF, TLS"]
  cf --> tun["Tunnel"]
  subgraph vm["One Hetzner VM (Docker Compose)"]
    cfd["cloudflared"] --> proxy["Caddy"]
    proxy --> web["web"]
    proxy --> api["api"]
    api --> pg[("PostgreSQL 18")]
    wrk["worker"] --> pg
  end
  tun --- cfd
  pg -->|encrypted WAL and base backups| r2[("R2")]
  pg -->|encrypted base backups| sb[("Storage Box")]
```

Do **not** introduce: Kubernetes before Stage 4, microservices without a measured reason, a service mesh, Redis before a measured need, multi-region before Stage 7.

## 20. Vendor Lock-in and Portability

| Component | Lock-in | Exit path |
| --------- | ------- | --------- |
| Hetzner VMs | Low | Terraform provider swap (AWS/Azure/GCP/other) for the VM module; Ansible and containers unchanged |
| Hetzner-specific services (Load Balancer, Volumes, Storage Box, Cloud Firewall) | Medium | Replace with the other cloud's equivalents or a self-run HAProxy/Caddy, block volumes and S3 |
| PostgreSQL (self-hosted, no vendor extensions) | Low | Dump or logical replication to any host or managed service (RDS, Cloud SQL, Neon) |
| Containers / k3s | Low | Standard OCI images and Helm charts run on EKS/AKS/GKE |
| R2 | Low | S3 API; `rclone`/`aws s3 sync` to S3 or B2 |
| Cloudflare DNS/CDN/WAF | Low–medium | Recreate records and rules with another DNS/CDN provider; Terraform is the record of truth |
| Cloudflare Tunnel, Access, Workers | Medium | Replace Tunnel with a public origin + allow-listed firewall; Workers only if adopted |
| Terraform | Low | OpenTofu is drop-in compatible |
| GitHub Actions + GHCR | Medium | Standard Docker images and scripts run in any CI |

Migration path to a hyperscaler: Stage 4+ workloads move unchanged to managed Kubernetes; PostgreSQL moves by logical replication (cutover with minutes of downtime); R2 by sync; DNS by Terraform. The expensive parts of a hyperscaler (managed services, egress) are never used, so there is nothing proprietary to untangle. A migration is justified by a customer/regulatory requirement, a sustained Hetzner capacity or price problem, or a compliance need, not by default.

## 21. Risks and Limitations

### 21.1 Risk register

| Risk | Impact | Mitigation |
| ---- | ------ | ---------- |
| Hetzner price increases (2026-04-01, 2026-06-15) and capacity restrictions on new orders | Budget overruns, cannot order cheap types | Portable design, 10–20% reserve, keep a second-provider migration runbook; check availability before planning spend |
| Single VM = single point of failure at Stages 1–2 | ≈ 99.5% availability at best (consistent with `cloud.md`) | State this to customers; rebuild automation; move to Stage 5 for 99.9% |
| Self-managed PostgreSQL | Data loss, long recovery | §11.3 gate, drills, off-vendor backups; fallback to managed |
| Solo operator (bus factor, on-call) | Slow response | Runbooks, alerts only for actionable events, minimal stack |
| Cloudflare dependency (Tunnel/CDN outage, ToS limits on non-HTML content) | Total outage of public access | Fallback origin mode documented; keep files on R2 |
| Terraform state loss or leak | Orphaned resources, secret exposure | Private bucket, second-copy state backup, secrets kept out of state where possible |
| R2 has no versioning or S3 object lock | Weaker ransomware/accident recovery | Second-vendor backup copy, evaluate R2 bucket locks |
| Latency from Pakistan to EU | Slow experience | Measure first; consider SIN1 or Cloudflare caching of more content |
| Pakistan-specific billing (card acceptance, VAT treatment) | Cannot pay or unexpected tax | Verify with Hetzner and Cloudflare before committing **[U]** |
| Data residency and student data (minors) | Legal exposure | Obtain legal review; make no compliance claims in product copy until reviewed |
| Kubernetes adopted too early | Operational overload | Stage gates in §19 |
| Cloudflare provider v5 churn | Broken plans | Pin versions; review every plan; read upgrade notes |

### 21.2 Unresolved architectural decisions (owner input needed)

| # | Decision | Options | Needed by |
| - | -------- | ------- | --------- |
| 1 | **Region** for production | EU (NBG1/HEL1) vs Singapore (SIN1): measure latency from Pakistan | Before first provisioning |
| 2 | **Database**: self-hosted PostgreSQL (this plan) vs managed (ADR-0006, Neon) | Needs the owner's tolerance for operational risk | Before real data |
| 3 | **Terraform vs OpenTofu** | Default Terraform; OpenTofu adds state encryption and a fully open licence | Start of implementation |
| 4 | **State backend** | R2 with `use_lockfile` (test first) vs HCP Terraform free tier | Before first apply |
| 5 | **Origin access**: Cloudflare Tunnel vs public 443 limited to Cloudflare IPs | Tunnel preferred; pricing/limits **[U]** | Stage 1 |
| 6 | **Next.js hosting**: Cloudflare Workers/OpenNext (owner preference, needs a spike on Free-plan CPU limit, `/api/*` routing, rewrites and headers) vs container on the VM (current default) | Spike before Stage 1 sizing | Before choosing the VM size |
| 7 | **CI deploy path to a closed SSH port**: Tunnel/Access vs ephemeral firewall rule vs self-hosted runner | | Stage 2 |
| 8 | **Backup tool**: pgBackRest vs WAL-G | Both viable | Stage 1 |
| 9 | **Cloudflare Pro** ($20–25/mo) | Only if Free quotas or analytics become limiting | Stage 3+ |
| 10 | **Logs and uptime backends** (hosted free tier vs self-hosted) and **email provider** | Free-tier terms are **[U]** | Stage 2 |
| 11 | **Domain and registrar**, including `.pk` vs a global TLD | Not purchased | Before staging |
| 12 | Legal review of hosting student data outside Pakistan | | Before launch |
| 13 | Hetzner payment method, VAT status and account verification from Pakistan | | Before account creation |

### 21.3 Differences from `cloud.md` and ADR-0006 (not yet edited)

1. **Database:** ADR-0006 and `cloud.md` choose Neon; this plan starts with self-hosted PostgreSQL (decision 2).
2. **Caddy on the VM:** ADR-0006 puts Caddy at the edge; this plan puts Cloudflare Tunnel at the edge and keeps Caddy/Traefik as an internal router.
3. **Backup versioning:** `cloud.md` D4 assumes bucket versioning on the backup store; R2 has none (§17).
4. **Prices:** CPX figures in `cloud.md` still match today's pages; CX/CAX are now flagged unavailable and Hetzner raised prices in April and June.
5. If this document is approved, update ADR-0006 and `cloud.md` D4 to match, in a separate change.

## 22. Implementation Roadmap

Nothing below is started. Each step needs the owner's approval before any account, spend or DNS change.

| Step | Work | Output | Gate |
| ---- | ---- | ------ | ---- |
| 0 | Owner answers decisions 1–5 and 11–13 in §21.2 | Updated ADR and this file | Owner |
| 1 | Measure latency from Pakistan to FSN/NBG/HEL and SIN | Region decision | Owner |
| 2 | Create accounts (Hetzner projects `staging`/`prod`, Cloudflare) with MFA and separate scoped tokens | Accounts | Owner, **spend begins** |
| 3 | Write `infra/bootstrap` and test R2 state locking on a throwaway bucket | Working remote state | Plan reviewed |
| 4 | Terraform: `staging` network, firewall, one VM, Cloudflare zone, DNS, Tunnel | Reproducible staging | `terraform plan` approved |
| 5 | Ansible roles: base hardening, Docker, PostgreSQL 18, PgBouncer, `cloudflared`, backups | VM rebuilt by one command | Staging |
| 6 | CI: image build to GHCR, deploy to staging, smoke tests, Terraform plan on PR | Pipeline | Staging |
| 7 | Backup and restore: WAL + base backups to R2 and Storage Box, **drill**, backup-age alert | Proven RPO/RTO | **Gate before any real data** |
| 8 | Monitoring baseline: uptime, error tracking, logs, key alerts | Alerting | Staging |
| 9 | Replicate to `production` with approvals, protections and deploy gates | Production Stage 1 | Owner approval |
| 10 | Review signals monthly (§19); schedule Stage 2–3 work when they appear | Capacity plan | Ongoing |

## 23. Official References

All fetched or checked on 2026-11-06 unless noted. Third-party items are labelled and were used only to learn about events (price changes, capacity notices), never as the sole source for a price.

**Cloudflare**

- Cloudflare: <https://www.cloudflare.com/>
- Plans and pricing: <https://www.cloudflare.com/plans/>, <https://www.cloudflare.com/plans/network-cdn.md>
- R2 pricing: <https://developers.cloudflare.com/r2/pricing/>
- R2 S3 API compatibility: <https://developers.cloudflare.com/r2/api/s3/api/>
- Workers pricing: <https://developers.cloudflare.com/workers/platform/pricing/>
- Pages limits: <https://developers.cloudflare.com/pages/platform/limits/>
- Rate limiting rules: <https://developers.cloudflare.com/waf/rate-limiting-rules/>
- Tunnel: <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/>
- Terraform: <https://developers.cloudflare.com/terraform/>, provider <https://github.com/cloudflare/terraform-provider-cloudflare>, registry <https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs>

**Hetzner**

- Hetzner Cloud: <https://www.hetzner.com/cloud/>
- Server catalogues: <https://www.hetzner.com/cloud/cost-optimized/>, <https://www.hetzner.com/cloud/regular-performance/>, <https://www.hetzner.com/cloud/general-purpose/>
- Load Balancer: <https://www.hetzner.com/cloud/load-balancer/>
- Storage Box: <https://www.hetzner.com/storage/storage-box/>
- Billing FAQ: <https://docs.hetzner.com/cloud/billing/faq/>
- Primary IPs: <https://docs.hetzner.com/cloud/servers/primary-ips/overview/>
- Volumes: <https://docs.hetzner.com/cloud/volumes/overview>
- Terraform provider: <https://github.com/hetznercloud/terraform-provider-hcloud>, registry <https://registry.terraform.io/providers/hetznercloud/hcloud/latest/docs>
- Cloud Controller Manager: <https://github.com/hetznercloud/hcloud-cloud-controller-manager>; CSI driver: <https://github.com/hetznercloud/csi-driver>
- Price changes and capacity (secondary, unofficial): <https://www.vincentschmalbach.com/hetzner-cheap-cloud-unavailable-price-increases/>, <https://heise.de/-11185981>. Hetzner's own price-adjustment page could not be retrieved on 2026-11-06 (404), so the April/June amounts are **[U]**.

**Kubernetes, IaC, observability, backups**

- k3s HA with embedded etcd: <https://docs.k3s.io/datastore/ha-embedded>
- RKE2 hardening guide: <https://docs.rke2.io/security/hardening_guide>
- Terraform S3 backend (state locking): <https://developer.hashicorp.com/terraform/language/backend/s3>
- OpenTofu: <https://opentofu.org/>
- Prometheus: <https://prometheus.io/docs/>; Grafana Loki: <https://grafana.com/docs/loki/latest/>; OpenTelemetry: <https://opentelemetry.io/docs/>
- pgBackRest: <https://pgbackrest.org/>; WAL-G: <https://github.com/wal-g/wal-g>; CloudNativePG: <https://cloudnative-pg.io/>
- Project docs: `cloud.md`, `docs/decisions/0001`, `0002`, `0006`, `docs/security.md`
