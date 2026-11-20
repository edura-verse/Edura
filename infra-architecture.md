# infra-architecture.md: Infrastructure Source of Truth (AWS Free plan + Cloudflare)

| | |
| --- | --- |
| **Status** | Implemented as code (`infra/aws`, `infra/cloudflare`, `.github/workflows/aws.yml`, `power.yml`, `cloudflare.yml`). Cloudflare R2 is live; the AWS stack is applied by the first run of the AWS workflow. |
| **Written** | 2026-11-08. **[V]** = checked against an official page or a live API this week; **[U]** = estimate or third-party figure: re-check before relying on it. |
| **History** | Hetzner → Oracle → Google Cloud (all 2026-11-07, dropped: GCP project billing was never linked) → **AWS + Cloudflare** (owner, 2026-11-08). |
| **Scope** | Edura monorepo: NestJS API, Next.js web, PostgreSQL 18. Market: Pakistan. Small system, solo developer. |
| **Owner rules** | Smallest setup that works; no Kubernetes; safe network design; the server runs only when needed ("winter soldier"); everything as code; no merge to `main` without the owner. |
| **Update rule** | Read this first for any hosting, deployment, Terraform, networking, security or cost question. Change it in the same commit as the decision. |

---

## 1. Summary

One small ARM server in AWS Sydney (the only region the Free plan allows this account) runs the web app and API in Docker; the database is **Supabase** (managed PostgreSQL), reached outbound over TLS so it stays on while the server sleeps. It accepts **no inbound connections at all**: visitors reach it through a Cloudflare Tunnel that the server dials out, and the owner gets a shell through AWS Systems Manager. It **switches itself off 3.5 hours after every start** and a schedule starts it on working days, so it costs a few dollars a month and the $100 Free plan credit lasts the whole Free plan. The network is laid out in three tiers across two zones so it can grow (load balancer, separate database) without renumbering.

## 2. Constraints that shaped the design

| Constraint | Consequence |
| --- | --- |
| AWS **Free plan**: $100 credit, ends 2027-05-08 (182 days from 2026-11-08) **[V]** (AWS Settings) | Every running hour spends credit. The server is off unless needed; no always-on paid services. |
| Free plan accounts **cannot create IAM identity providers** **[V]** (console: "activate advanced features"); activation is irreversible **[V]** ([FAQ](https://aws.amazon.com/free/free-tier-faqs/)) | Owner decision 2026-11-08: stay on the Free plan. GitHub deploys with the access key of IAM user `edura-github-deploy` (repository secrets), rotated every 90 days. |
| Regions **[V]** (probed from CI 2026-11-08): 17 regions are *enabled*, but the Free plan's organization policy (SCP) **denies every region except ap-southeast-2** | Region **ap-southeast-2 (Sydney)**. Round trips from Pakistan ≈ 250–300 ms **[U]**: fine for testing. After upgrading (or activating advanced features) move to **ap-south-1 (Mumbai)**: change `var.region`, copy the data snapshot across, apply. |
| No domain yet | Public address is a Cloudflare **quick tunnel** (`https://<random>.trycloudflare.com`, new on every start, for testing only). With a domain it becomes a named tunnel on the real hostname (§11). |
| Small system | No Kubernetes, no load balancer, no RDS, no NAT gateway. One host; growth path in §11. |

## 3. Architecture

```text
Visitor (Pakistan)
  → Cloudflare edge (TLS, DDoS; WAF + cache once the domain zone exists)
  → Cloudflare Tunnel  ◄── dialed OUT by the host (TCP/UDP 7844); nothing listens on the internet
  → EC2 t4g.small "edura-host", subnet public-a (ap-southeast-2a), security group: NO inbound rules
       Docker network "edge":  cloudflared ──► api:8080
       shared namespace:       web (Next.js :8080) ──► api (NestJS 127.0.0.1:4000)
       api, migrate ──► Supabase session pooler :5432 (outbound, TLS verify-full against Supabase's root CA)
       EBS gp3 10 GB root (encrypted) + EBS gp3 10 GB data volume /var/lib/edura (no longer used by the app)
Owner shell: AWS SSM Session Manager (no SSH, no port 22, no key pairs)
Releases: GitHub Actions → ECR (arm64 images) → SSM Run Command on the host
State: Terraform state in Cloudflare R2 (edura-tfstate); host files in S3 (edura-host-<account>)
```

Why one host: the system is small, and splitting web/API/database onto managed services (ALB ≈ $18/month, RDS ≈ $15+/month, NAT ≈ $33/month **[U]**) would spend the whole credit in a few months for no user-visible benefit at this size.

## 4. Network and subnetting (`infra/aws/network.tf`)

VPC `10.30.0.0/16`, one `/20` block per tier (room for 16 `/24` subnets each), two availability zones per tier.

| Tier | Block | Subnet a (ap-southeast-2a) | Subnet b (ap-southeast-2b) | Route | Used by |
| --- | --- | --- | --- | --- | --- |
| public | `10.30.0.0/20` | `10.30.0.0/24` | `10.30.1.0/24` | internet gateway | the host today; a load balancer later |
| app | `10.30.16.0/20` | `10.30.16.0/24` | `10.30.17.0/24` | none (S3 gateway endpoint) | app servers behind a load balancer later |
| data | `10.30.32.0/20` | `10.30.32.0/24` | `10.30.33.0/24` | none (S3 gateway endpoint) | RDS or a database host later |

- **No NAT gateway** (≈ $33/month + data **[U]**). The host reaches the internet through its own public IPv4 (outbound only; released while the server is stopped, so not billed then). Private tiers reach S3 (and the AWS-hosted Amazon Linux repositories) through the free **S3 gateway endpoint**.
- **Host security group:** **no inbound rules.** Outbound only TCP 443 (AWS APIs, ECR, S3, packages, images) and TCP/UDP 7844 (Cloudflare Tunnel). DNS and NTP go to the VPC's link-local services, which security groups never filter.
- **Default security group** stripped of all rules, so nothing can accidentally use it.
- **Data-tier network ACL:** inbound TCP 5432 only from `10.30.0.0/19` (public + app tiers), replies only back to them, everything else denied. Ready for a separate database.
- Subnets, route tables, ACLs and the gateway endpoint cost nothing.

## 5. Host and containers (`infra/aws/host.tf`, `infra/aws/host/`)

| Item | Choice | Why |
| --- | --- | --- |
| Instance | **t4g.small** (2 vCPU burstable ARM, 2 GiB), Amazon Linux 2023 arm64 | Cheapest size that fits web + API + PostgreSQL; Graviton is cheaper per hour than x86 **[U]** |
| CPU credits | **standard** | `unlimited` can bill for sustained bursts; standard throttles instead |
| Memory | api 384 MiB, web 384 MiB, cloudflared 128 MiB + 1 GiB swap | Fits 2 GiB with room for the OS |
| Boot | `cloud-init.sh` (first boot only): Docker, Compose v5.7.0 (checksum-pinned), log rotation, swap, `edura.service` | Everything that changes lives in S3 (`compose.yml`, `up.sh`), so changes never need a new server |
| Every boot and deploy | `edura-up` → syncs `host/` from S3 → `up.sh` | Mounts the data volume, writes runtime env files from Parameter Store, pulls the release, migrates, starts the tunnel and the app |
| Containers | `cap_drop: ALL`, `no-new-privileges`, read-only filesystems, memory limits, no published ports | A compromised app process can do very little |
| Database | **Supabase** project (managed PostgreSQL), reached through its session pooler on TCP 5432, TLS `verify-full` against Supabase's root CA (`host/supabase-ca.crt`, valid to 2031). The app's three roles are created there by `migrate.js bootstrap` with `MANAGED_DATABASE=true` | Stays on and backed up while the server powers off; the app's production checks (`DATABASE_SSL=require`, verified certificate) still hold |
| Roles | The repo's model unchanged: `migrate` (one-shot) gets admin/migrator/platform URLs; `api` gets only `app_runtime` | Least privilege as in `docker-compose.yml` |
| Web ↔ API | `web` shares the `api` container's network namespace; API on `127.0.0.1:4000` | `API_ORIGIN` loopback rule and `TRUSTED_PROXIES=127.0.0.1` work as designed |
| Client IP | `CLIENT_IP_HEADER=cf-connecting-ip` | Safe because the only way in is the tunnel, and Cloudflare sets this header |

## 6. Data, secrets and backups

- **Database connection:** the owner puts the Supabase admin connection string (Project Settings → Database → Connection string → **Session pooler**, with the database password) into Parameter Store as `/edura/supabase-url` (`SecureString`), by hand in the AWS console. It never passes through GitHub. The project (`fdhuubjwmnplysbucvva`) runs PostgreSQL 17 in **ap-northeast-2 (Seoul)**; bootstrap adds a SQL `uuidv7()` on servers older than 18. The **direct** host `db.<ref>.supabase.co` is **IPv6-only** and the EC2 host has no IPv6, so only the session pooler (`aws-0-ap-northeast-2.pooler.supabase.com:5432`, IPv4, logins `role.<ref>`) works. Supabase's web API keys are not used: the app talks to PostgreSQL directly, and bootstrap takes the `public` schema away from Supabase's API roles. Turning the Data API off in Supabase project settings closes it twice.
- **Secrets** are generated **on the host** at its first start (the app roles' passwords, `APP_ENCRYPTION_KEY`) and stored in **SSM Parameter Store** as `SecureString` under `/edura/` (standard tier: free). They never pass through GitHub, never appear in logs, and survive replacing the server. The script regenerates only when Parameter Store answers "not found", never on a network error.
- **Data volume** `edura-data` held the old PostgreSQL container's data. It is kept (`prevent_destroy`) until the owner decides it can go.
- **Backups:** Supabase's own. The Free plan has no confirmed backups **[U]**; the Pro plan keeps daily backups for 7 days **[U]**. Move to Pro before real school data.
- **Off-site copy (next step):** nightly `pg_dump` to the Cloudflare R2 bucket `edura-backups` (APAC, created). Needs a scoped R2 key the owner creates (Cloudflare dashboard → R2 → Manage API tokens, Object Read & Write on `edura-backups` only).
- **Restore drill** (before real data): restore a Supabase backup into a new project, point a test server at it, run the app's read checks; record the time taken.

## 7. Power management: "winter soldier" (`infra/aws/power.tf`, `host/up.sh`)

| Mechanism | What it does | Cost |
| --- | --- | --- |
| **Auto-off** (systemd timer on the host) | Powers the server off **3.5 h after every start** (`auto_off_minutes = 210`), however it was started. Armed first thing at boot. Shutdown from inside = instance **stopped**, never deleted. | $0 |
| **Power-on schedule** (EventBridge Scheduler → `ec2:StartInstances`) | 09:00 Pakistan time, Monday–Saturday (`power_on_cron`); switch off with `power_on_enabled = false` | $0 (14 M invocations/month free) |
| **Backstop stop** (EventBridge Scheduler → `ec2:StopInstances`) | 23:59 daily, in case the host ever hangs | $0 |
| **Manual** | `Power` workflow (on / off / status; button appears once merged to `main`) or EC2 console → Instance state | $0 |

While stopped: no compute, no public IPv4 charge; only the 20 GB of disks (~$1.8/month **[U]**) and snapshots are billed. Each start gets a new quick-tunnel address until the domain exists; the Power workflow and the deploy summary print it.

## 8. Security controls (SecOps)

| Area | Control |
| --- | --- |
| Exposure | No inbound ports anywhere; no SSH; no key pairs; origin unreachable except through Cloudflare |
| Identity | Host role: only its ECR repos, its S3 prefix, `/edura/*` parameters, and SSM core; scheduler role: start/stop of this one instance; DLM role: AWS-managed snapshot policy |
| Instance metadata | IMDSv2 required, hop limit 1 (containers cannot read the host's AWS credentials) |
| Encryption | EBS encryption on by default for the region; both volumes encrypted; S3 server-side encryption; database traffic TLS 1.2+; secrets as `SecureString` |
| S3 | Host bucket private with its own public access block; new buckets block public access by default (the account-wide block is AWS-managed on the Free plan and not tracked by Terraform) |
| Containers | Dropped capabilities, no privilege escalation, read-only, memory caps, log rotation |
| Supply chain | Compose binary checksum-pinned; cloudflared version-pinned; ECR tags immutable; ECR scan on push; Trivy blocks releases with fixable CRITICAL vulnerabilities; Trivy scans the Terraform (report) |
| Patching | `dnf upgrade --security` on first boot; images rebuilt on every release from current base images |
| CI credentials | Access key of `edura-github-deploy` (AdministratorAccess) in repository secrets; **rotate every 90 days**; narrow to the services above once the stack is stable; never pasted into chat or logs |
| App | Existing controls unchanged (rate limits, RLS, session hardening; see `docs/security-audit.md`) |
| Not enabled (cost) | GuardDuty (paid after trial), CloudTrail trail (event history's free 90 days suffices now), VPC flow logs (CloudWatch cost). Revisit at the Paid stage. |

## 9. CI/CD (`.github/workflows/aws.yml`)

```text
push (app or infra/aws) ─► infra:   Trivy IaC scan → terraform apply (state: R2 edura-tfstate/aws/)
                         ─► build:   arm64 runner (native) → docker build api + web → Trivy → push ECR :<commit>
                         ─► release: /edura/image-tag = <commit>
                                     server on  → SSM Run Command edura-up → smoke test (home 200, sign-in 4xx)
                                     server off → picked up at next power-on
```

- R2 keys for the state backend are derived from `CLOUDFLARE_API_TOKEN` and passed only in `backend.hcl`, so they never collide with the AWS keys.
- Rollback: re-run the workflow for an earlier commit (ECR keeps 3 images), or set `/edura/image-tag` to an older commit and run `edura-up`.
- GitHub Free private repo: environments/required reviewers unavailable **[V]**; `workflow_dispatch` buttons appear only for files on `main`.

## 10. Cost (ap-southeast-2)

Prices **[U]** (Sydney is one of the dearer regions): t4g.small ≈ $0.0212/h, public IPv4 $0.005/h, gp3 ≈ $0.096/GB-month, snapshots ≈ $0.055/GB-month, ECR $0.10/GB-month.

| Item | Winter soldier (~120 h/month on) | Always on (730 h) |
| --- | --- | --- |
| EC2 t4g.small | $2.55 | $15.50 |
| Public IPv4 (only while running) | $0.60 | $3.65 |
| EBS 20 GB gp3 (always) | $1.90 | $1.90 |
| Snapshots (7 daily, incremental) | ≤ $0.50 | ≤ $0.50 |
| ECR (~1 GB) | $0.10 | $0.10 |
| S3, Parameter Store, Scheduler, DLM, Budgets, Cloudflare Tunnel + R2 | $0 | $0 |
| **Monthly** | **≈ $5.65** | **≈ $21.65** |
| **Free plan (6 months)** | **≈ $34 of $100** | ≈ $130: credit runs out in month 5 |

Cost rules: no NAT gateway, load balancer, RDS, Elastic IP, detailed monitoring or `unlimited` CPU credits during the Free plan; ECR keeps 3 images; snapshots keep 7; budget alarm (`ALERT_EMAIL` repository secret) at 50%/90% of $10/month on **gross** cost (credits excluded, so it shows how fast credit is used). AWS's own Free plan notices also arrive by email.

Decision point **~2027-04-01** (≈ 5 weeks before the Free plan ends): upgrade to a Paid plan or move. Without action AWS closes the account at the end of the plan.

## 11. Growth path

| Trigger | Change | Effect on this design |
| --- | --- | --- |
| Domain bought | Cloudflare zone; named tunnel; DNS, TLS 1.2+, cache rules for static assets, WAF managed rules, one rate-limit rule (`infra/cloudflare`) | Store the tunnel token as `/edura/tunnel-token` and the address as `/edura/site-url`; `up.sh` switches automatically |
| Real users | Power-on schedule widened or auto-off disabled (`auto_off_minutes = 0`); off-site backups to R2 running; restore drill done | Cost moves toward the "always on" column |
| Memory pressure | t4g.medium (4 GiB) | One variable |
| Database needs isolation | PostgreSQL on its own host or RDS in the **data** tier (NACL already in place) | Paid stage |
| More than one app server | ALB in **public**, app servers in **app** tier, NAT or IPv6 egress | Paid stage |
| Kubernetes | Not planned | — |

## 12. Runbook

| Task | How |
| --- | --- |
| Turn on / off / status | `Power` workflow (after merge to `main`) or EC2 console → `edura-host` → Instance state |
| Find the site address | Deploy/Power workflow summary, or Parameter Store `/edura/public-url` |
| Shell on the server | EC2 console → `edura-host` → Connect → Session Manager |
| Logs | Session Manager → `sudo docker compose -f /opt/edura/compose.yml logs -f api web` |
| Redeploy current release | Session Manager → `sudo /usr/local/bin/edura-up` |
| Rotate the CI key | IAM → `edura-github-deploy` → create new key → `gh secret set` both secrets → delete old key |
| Restore data | Create a volume from a snapshot in ap-southeast-2a → stop server → swap the data volume (Terraform `aws_ebs_volume.data`) → start |
| Change the schedule | `infra/aws/main.tf` variables `auto_off_minutes`, `power_on_cron`, `power_on_enabled`, `power_off_cron` → push |

## 13. Risks and open decisions

| Risk | Mitigation |
| --- | --- |
| Single host = single point of failure | Separate data volume + daily snapshots; rebuild by Terraform in minutes; acceptable for a test system |
| Quick tunnel address changes and is for testing only | Buy the domain before showing the site to schools |
| Long-lived CI key with admin rights | 90-day rotation; narrow the policy after the first stable apply; delete immediately if exposed |
| Sydney is far from Pakistan | Accept for testing; move to Mumbai at the Paid stage (§2) |
| AWS account verification still pending (CloudShell blocked) | If Terraform is refused, wait for AWS's verification email and re-run |
| Free plan ends 2027-05-08 | Decision by ~2027-04-01 |

Open owner decisions: domain and registrar; email provider (for `OtpService`); R2 backup key; **R2 key for file uploads**; when to widen the power schedule.

**File uploads (quiz images and audio, lesson media, pathway resources).** The API stores files in the R2 bucket `edura-files` through R2's S3 API. It reads `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (optionally `R2_BUCKET`, default `edura-files`) from its environment. The owner creates a key scoped to Object Read & Write on that one bucket (Cloudflare dashboard → R2 → Manage API tokens) and adds the three values to the host's secrets; this is not wired into `infra/aws/host` yet. Until it is, the production API answers uploads with `STORAGE_NOT_CONFIGURED` and every other feature keeps working. Development and tests use a local folder (`.data/files`), never R2. Each organization may store `STORAGE_QUOTA_MB` (default 500).

## 14. References

- AWS Free plan and advanced features: https://aws.amazon.com/free/free-tier-faqs/
- Cloudflare Tunnel: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/
- R2 S3 credentials from API tokens: https://developers.cloudflare.com/r2/api/tokens/
- EventBridge Scheduler universal targets: https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-universal.html
- GitHub-hosted arm64 runners: https://docs.github.com/en/actions/reference/runners/github-hosted-runners
