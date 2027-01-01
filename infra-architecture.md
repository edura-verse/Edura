# infra-architecture.md: Infrastructure Source of Truth (AWS Free plan + Cloudflare)

| | |
| --- | --- |
| **Status** | Implemented as code (`infra/aws`, `infra/cloudflare`, `.github/workflows/aws.yml`, `power.yml`, `cloudflare.yml`). Cloudflare R2 is live; the AWS stack is applied by the first run of the AWS workflow. |
| **Written** | 2026-11-08. **[V]** = checked against an official page or a live API this week; **[U]** = estimate or third-party figure: re-check before relying on it. |
| **History** | Hetzner → Oracle → Google Cloud (all 2026-11-07, dropped: GCP project billing was never linked) → **AWS + Cloudflare** (owner, 2026-11-08). |
| **Scope** | Edura monorepo: NestJS API, Next.js web, PostgreSQL 18. Market: Pakistan. Small system, solo developer. |
| **Owner rules** | Smallest setup that works; no Kubernetes; safe network design; the server runs only when needed ("winter soldier"); everything as code; no merge to `main` without the owner. |
| **Environments** | Production (`edura-host`) and dev/staging (`edura-dev`, §15, 2026-12-09). |
| **Update rule** | Read this first for any hosting, deployment, Terraform, networking, security or cost question. Change it in the same commit as the decision. |

---

## 1. Summary

One small ARM server in AWS Sydney (the only region the Free plan allows this account) runs the web app and API in Docker; the database is **Supabase** (managed PostgreSQL), reached outbound over TLS so it stays on while the server sleeps. It accepts **no inbound connections at all**: visitors reach it through a Cloudflare Tunnel that the server dials out, and the owner gets a shell through AWS Systems Manager. It **switches itself off 3.5 hours after every start** and a schedule starts it on working days, so it costs a few dollars a month and the $100 Free plan credit lasts the whole Free plan. The network is laid out in three tiers across two zones so it can grow (load balancer, separate database) without renumbering.

A second server of the same size, **dev/staging** (`edura-dev`, §15), sits beside it for developing and testing (1–5 people). It has its own free database and secrets, starts only by hand, and switches itself off 3 hours after every start: about $2 a month.

**Neither server scales automatically.** Production is one `t4g.small` (2 GiB). Growing it is a one-variable change (`instance_type`, §11). Automatic scaling needs a load balancer and more servers (≈ $18/month and up), which is a Paid-stage decision.

## 2. Constraints that shaped the design

| Constraint | Consequence |
| --- | --- |
| AWS **Free plan**: $100 credit, ends 2027-05-08 (182 days from 2026-11-08) **[V]** (AWS Settings) | Every running hour spends credit. The server is off unless needed; no always-on paid services. |
| Free plan accounts **cannot create IAM identity providers** **[V]** (console: "activate advanced features"); activation is irreversible **[V]** ([FAQ](https://aws.amazon.com/free/free-tier-faqs/)) | Owner decision 2026-11-08: stay on the Free plan. GitHub deploys with the access key of IAM user `edura-github-deploy` (repository secrets), rotated every 90 days. |
| Regions **[V]** (probed from CI 2026-11-08): 17 regions are *enabled*, but the Free plan's organization policy (SCP) **denies every region except ap-southeast-2** | Region **ap-southeast-2 (Sydney)**. Round trips from Pakistan ≈ 250–300 ms **[U]**: fine for testing. After upgrading (or activating advanced features) move to **ap-south-1 (Mumbai)**: change `var.region`, copy the data snapshot across, apply. |
| No domain yet | Public address is a Cloudflare **quick tunnel** (`https://<random>.trycloudflare.com`, new on every start, for testing only). With a domain it becomes a named tunnel on the real hostname (§11). School addresses (`<school-code>.<domain>`) start on Domain day. |
| Small system | No Kubernetes, no load balancer, no RDS, no NAT gateway. One host; growth path in §11. |

## 3. Architecture

```text
Visitor (Pakistan)
  → Cloudflare edge (TLS, DDoS; WAF + cache once the domain zone exists)
  → Cloudflare Tunnel  ◄── dialed OUT by the host (TCP/UDP 7844); nothing listens on the internet
  → EC2 t4g.small "edura-host", subnet public-a (ap-southeast-2a), security group: NO inbound rules
       Docker network "edge":  cloudflared ──► gateway:8080 (Caddy; network alias "api")
       gateway's namespace:    gateway ──► web-blue :3001 | web-green :3002 (Next.js, loopback)
                               web ──► gateway 127.0.0.1:4000 ──► api-blue | api-green :4000 (network "app")
       worker (webhook outbox) · watchdog (restarts unhealthy containers) · logs (Axiom)   (§16)
       api, worker, migrate ──► Supabase session pooler :5432 (outbound, TLS verify-full against Supabase's root CA)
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
| Memory | limits: api 384 MiB (×2 for a minute during a release), web 384 MiB (same), worker 160 MiB, gateway 64 MiB, watchdog 32 MiB, cloudflared 128 MiB, logs 96 MiB, WhatsApp gateway 224 MiB (only once linked), internal portal 256 MiB (only while on); + 1 GiB swap | Measured use and the 2 GiB budget: §16 |
| Boot | `cloud-init.sh` (first boot only): Docker, Compose v5.7.0 (checksum-pinned), log rotation, swap, `edura.service` | Everything that changes lives in S3 (`compose.yml`, `up.sh`), so changes never need a new server |
| Every boot and deploy | `edura-up` → syncs `host/` from S3 → `up.sh` | Mounts the data volume, writes runtime env files from Parameter Store, pulls the release, migrates only if needed, then starts or blue/green-swaps only what changed (§16) |
| Containers | `cap_drop: ALL`, `no-new-privileges`, read-only filesystems, memory limits, no published ports | A compromised app process can do very little |
| Database | **Supabase** project (managed PostgreSQL), reached through its session pooler on TCP 5432, TLS `verify-full` against Supabase's root CA (`host/supabase-ca.crt`, valid to 2031). The app's three roles are created there by `migrate.js bootstrap` with `MANAGED_DATABASE=true` | Stays on and backed up while the server powers off; the app's production checks (`DATABASE_SSL=require`, verified certificate) still hold |
| Roles | The repo's model unchanged: `migrate` (one-shot) gets admin/migrator/platform URLs; `api` gets only `app_runtime`; `portal` gets `app_runtime` and `app_platform` | Least privilege as in `docker-compose.yml` |
| Web ↔ API | `web` shares the **gateway's** network namespace and calls `127.0.0.1:4000`, which the gateway forwards to the live API copy | `API_ORIGIN` loopback rule unchanged; the API trusts `127.0.0.1` and the gateway's fixed address `172.30.10.2` (`TRUSTED_PROXIES`) |
| Client IP | `CLIENT_IP_HEADER=cf-connecting-ip` | Safe because the only way in is the tunnel, and Cloudflare sets this header |

## 6. Data, secrets and backups

- **Database connection:** the owner puts the Supabase admin connection string (Project Settings → Database → Connection string → **Session pooler**, with the database password) into Parameter Store as `/edura/supabase-url` (`SecureString`), by hand in the AWS console. It never passes through GitHub. Since 2026-11-26 the project is `bsuvhhrghyoxoeihlozm`, PostgreSQL 17 in **ap-southeast-2 (Sydney)**, next to the host (moved by a one-off workflow, removed after use and kept in git history; GitHub secret `SUPABASE_URL_SYDNEY`, which deploys and backups read). The old project `fdhuubjwmnplysbucvva` in ap-northeast-2 (Seoul) is still secret `SUPABASE_URL`, read-only for the app, to be paused. The Sydney project switches row-level security on for every new `public` table (event trigger `ensure_rls`): a table meant to be global must have it switched off again, or the trigger disabled; bootstrap adds a SQL `uuidv7()` on servers older than 18. The **direct** host `db.<ref>.supabase.co` is **IPv6-only** and the EC2 host has no IPv6, so only the session pooler (`aws-1-ap-southeast-2.pooler.supabase.com:5432`, IPv4, logins `role.<ref>`) works. Supabase's web API keys are not used: the app talks to PostgreSQL directly, and bootstrap takes the `public` schema away from Supabase's API roles. Turning the Data API off in Supabase project settings closes it twice.
- **AI provider (optional):** the language model behind Rahbar and the AI tools is Google Gemini on the free tier, called from the API with a key made by hand in Google AI Studio. The key is the GitHub secret `GEMINI_API_KEY`; the AWS workflow's Terraform (`infra/aws/ai.tf`) puts it in Parameter Store as `/edura/gemini-api-key` (`SecureString`), and `up.sh` writes it into the API's environment at each start (`AI_PROVIDER=gemini`). Without the secret the server runs with AI off. The API tries a list of free-tier models in turn (`backend/src/platform/ai/chain.ts`): when one is full (Google answers "too many requests", or Edura's own count of that model's per-minute and per-day limit says so) the same question goes to the next model within the same request, and a full model rests until it should have room again (until Pacific midnight for a day's quota, at most an hour between looks). `/edura/ai-models` (`String`, optional, by hand: `id, id@perMinute/perDay`) sets the models and their order; without it the built-in free-tier list is used. Dev has its own key (`GEMINI_API_KEY_DEV`, `/edura-dev/gemini-api-key`) from a separate Google project, so testing cannot use up production's free quota. On the free tier Google may use prompts to improve its products (its pricing page says so); turning on billing in AI Studio switches that off. Amazon Bedrock is no longer used; its Terraform in `ai.tf` stays off unless the repository variable `BEDROCK_AI` is `true`. Usage per model: owner portal → AI usage.
- **Secrets** are generated **on the host** at its first start (the app roles' passwords, `APP_ENCRYPTION_KEY`) and stored in **SSM Parameter Store** as `SecureString` under `/edura/` (standard tier: free). They never pass through GitHub, never appear in logs, and survive replacing the server. The script regenerates only when Parameter Store answers "not found", never on a network error.
- **Data volume** `edura-data` held the old PostgreSQL container's data. It is kept (`prevent_destroy`) until the owner decides it can go.
- **Backups:** Supabase's own. The Free plan has no confirmed backups **[U]**; the Pro plan keeps daily backups for 7 days **[U]**. Move to Pro before real school data.
- **Own copy, nightly (`backup.yml`):** a GitHub Actions job at 02:30 Pakistan time runs `pg_dump` (schemas `public` and `drizzle`) over the session pooler, encrypts it with `age` to the keys in `BACKUP_AGE_RECIPIENTS` (yours, kept offline, plus the CI test key) and stores it in the R2 bucket `edura-backups` under `db/`. A lifecycle rule in `infra/cloudflare` deletes copies after 30 days (about 30 small files, inside R2's free 10 GB **[U]**). It runs on GitHub, not on the host, because the host is off most of the day. The R2 key it uses is scoped to that one bucket (`BACKUP_R2_*` secrets), separate from the Terraform-state key. The job checks the archive is readable and that the upload size matches.
- **Restore drill, monthly (`restore-test.yml`):** takes the newest backup, decrypts it with the CI test key, restores it into a throwaway PostgreSQL 17 and checks that every table and the migration history came back; row counts (never contents) go to the run summary. It fails when the newest backup is older than 36 hours, so it also catches `backup.yml` silently not running. Run it by hand after the first backup. It proves the data restores; the full recovery rehearsal (new Supabase project, test server pointed at it, the app's read checks, time taken) is still worth doing once before real school data.
- **First-run caveat:** whether the Supabase admin login can read tables owned by `app_migrator` was not testable offline. If the first backup fails with "permission denied for table", run once in the Supabase SQL editor `GRANT app_migrator TO postgres WITH INHERIT TRUE, SET TRUE;` and re-run.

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
| Supply chain | Compose binary checksum-pinned; cloudflared version-pinned; ECR tags immutable; ECR scan on push; Trivy blocks releases with fixable CRITICAL vulnerabilities; Trivy scans the Terraform (**report only**: the findings were never triaged, so blocking could stop deploys; read the first run's output, then add `--exit-code 1`); every GitHub Action pinned by commit SHA (Dependabot bumps them); a Trivy secret scan fails CI when a secret is committed to the tree (history is not scanned: see Runbook, One-time setup) |
| Patching | `dnf upgrade --security` on first boot; images rebuilt on every release from current base images |
| CI credentials | Two IAM users, because the Free plan cannot do keyless sign-in. `edura-github-deploy` (AdministratorAccess, created by hand) is used **only** by the Terraform job. `edura-github-app` (`infra/aws/ci-access.tf`) is used by build, release, power, the morning check and the key-age check: it can push the two images, move `/edura/image-tag`, run the deploy command on this one host, start/stop this one host, and read two parameters, the power schedule and key ages. No IAM, no network, no data. Terraform state uses an R2 token scoped to `edura-tfstate` (`R2_STATE_*`); the Cloudflare account token is used only by the Cloudflare workflow. **Rotate every 90 days**; `keys.yml` fails weekly once an AWS key passes 75 days; never pasted into chat or logs |
| Detection | `watch.yml` (09:45 Pakistan time, Mon-Sat) fails, and GitHub emails you, if the server did not start or the site does not answer; two CloudWatch alarms (host status check, CPU credits) email through SNS to `ALERT_EMAIL`; `restore-test.yml` fails if backups stop; IAM Access Analyzer (anything in the account reachable from outside) is written but **off on the Free plan**, whose account policy refuses to create it (`access_analyzer` in `infra/aws/monitoring.tf`). All free. **Alarms and the budget stay off until the `ALERT_EMAIL` secret is set.** |
| App | Existing controls unchanged (rate limits, RLS, session hardening; see `docs/security-audit.md`) |
| Not enabled (cost) | GuardDuty (paid after trial), CloudTrail trail (event history's free 90 days suffices now), VPC flow logs (CloudWatch cost). Revisit at the Paid stage. |
| Not available (GitHub Free, private repo) **[V]** | Branch protection and rulesets (API: "Upgrade to GitHub Pro"), environments with reviewers, GitHub secret scanning and code scanning. "Nothing reaches `main` without the owner" is therefore a rule of discipline, not an enforced one. GitHub Pro (about $4/month **[U]**) would enforce it and let deploy secrets live in an environment only `main` can read: owner decision. |

## 9. CI/CD (`.github/workflows/aws.yml`)

```text
Run workflow ─► infra:   [admin key] prod only: Trivy IaC scan → terraform apply (state: R2 edura-tfstate/aws/)
             ─► plan:    [app key] git diff since each service's released commit → which images to build
             ─► build:   [app key] arm64 runner (native) → docker build (only changed: api and/or web) → Trivy → push ECR :<commit>
             ─► release: [app key] dev only: upload this commit's host/ files to S3 dev/
                         /<env>/image-tag = "api=<commit> web=<commit>"
                         server on  → .github/scripts/rollout.sh (SSM edura-up) → smoke.sh (home 200, sign-in 4xx)
                                      either fails → previous image-tag back + rollout again
                         server off → picked up at next power-on

other workflows:  ci.yml (every PR: secret scan, lint, types, drift, tests, build, `pnpm audit`)
                  backup.yml (nightly) · restore-test.yml (monthly) · watch.yml (09:45 Mon-Sat) · keys.yml (weekly)
                  power.yml · cloudflare.yml (infra/cloudflare)
```

- Only the `infra` job holds the admin AWS key. Terraform state credentials are an R2 token scoped to one bucket (`R2_STATE_*`) and are passed only in `backend.hcl`, so they never collide with the AWS keys.
- Scheduled workflows (`backup`, `restore-test`, `watch`, `keys`) run **only from the default branch**, so they start once this is merged to `main`. Until then use the manual "Run workflow" button, which also appears only for files on `main`.
- Rollback: automatic when a release fails its rollout or smoke test (§16). By hand: Run workflow with `rollback_to` = a commit or the `api=… web=…` pair from an earlier run's summary (ECR keeps the last 10 builds per image, dev's included), or set `/edura/image-tag` and run `edura-up`.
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
| S3, Parameter Store, Scheduler, DLM, Budgets, Cloudflare Tunnel + R2 (state, files, 30 days of encrypted backups), SNS email, 2 CloudWatch alarms, IAM Access Analyzer, and the few GitHub Actions minutes backup/restore/watch/keys use (about 10 a day, inside the 2,000 free a month on a private repo **[U]**) | $0 | $0 |
| **Monthly** | **≈ $5.65** | **≈ $21.65** |
| + Dev/staging server (§15, ~40 h/month on) | ≈ $2.00 | ≈ $2.00 |
| **Monthly, both servers** | **≈ $7.65** | **≈ $23.65** |
| **Free plan (6 months)** | **≈ $46 of $100** | ≈ $140: credit runs out in month 5 |

Cost rules: no NAT gateway, load balancer, RDS, Elastic IP, detailed monitoring or `unlimited` CPU credits during the Free plan; ECR keeps 10 images (shared by both servers, so dev releases never expire the one production runs); snapshots keep 7; budget alarm (`ALERT_EMAIL` repository secret) at 50%/90% of $10/month on **gross** cost (credits excluded, so it shows how fast credit is used). AWS's own Free plan notices also arrive by email.

Decision point **~2027-04-01** (≈ 5 weeks before the Free plan ends): upgrade to a Paid plan or move. Without action AWS closes the account at the end of the plan.

## 11. Growth path

| Trigger | Change | Effect on this design |
| --- | --- | --- |
| Domain bought | Already written, dormant: `infra/cloudflare/edge.tf` (zone, DNSSEC, TLS 1.2 minimum, always-HTTPS, named tunnel and DNS, one rate-limit rule, Turnstile widget, Access on the owner portal). Set the repository variable `DOMAIN` to switch it on: "Domain day" below. Not yet written: cache rules for static assets | Store the tunnel token as `/edura/tunnel-token` and the address as `/edura/site-url`; `up.sh` switches automatically |
| Real users | Power-on schedule widened or auto-off disabled (`auto_off_minutes = 0`; also change the cron in `watch.yml`); Supabase Pro; full recovery rehearsal done (§6); nightly R2 backups already running | Cost moves toward the "always on" column |
| Memory pressure | t4g.medium (4 GiB) | One variable |
| Database needs isolation | PostgreSQL on its own host or RDS in the **data** tier (NACL already in place) | Paid stage |
| More than one app server | ALB in **public**, app servers in **app** tier, NAT or IPv6 egress | Paid stage |
| Kubernetes | Not planned | — |

## 12. Runbook

| Task | How |
| --- | --- |
| Turn on / off / status | `Power` workflow (after merge to `main`; choose `prod` or `dev`) or EC2 console → `edura-host` / `edura-dev` → Instance state |
| Try a branch on dev/staging | Actions → `AWS` → Run workflow → pick the branch, environment `dev`. Applies that branch's dev Terraform (`infra/aws/dev`, never production's), then builds and releases it to `edura-dev`. A branch from before 2026-12-12 has no `infra/aws/dev` and only releases. If dev is off, it starts on that release at the next `Power` → `on` . **The branch must contain the 2026-12-09 dev/staging change** (merge `main` into it first): the form uses the branch's own `aws.yml`, and an older one has no `environment` choice and releases to **production** |
| Find the site address | Deploy/Power workflow summary, or Parameter Store `/edura/public-url` |
| Shell on the server | EC2 console → `edura-host` → Connect → Session Manager |
| Logs | Session Manager → `sudo docker compose -f /opt/edura/compose.yml logs -f api web` |
| Redeploy current release | Session Manager → `sudo /usr/local/bin/edura-up` |
| Rotate the CI keys (every 90 days; `keys.yml` warns at 75) | For each of `edura-github-deploy` (secrets `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) and `edura-github-app` (`AWS_APP_*`): IAM → user → Security credentials → create new key → `gh secret set` both secrets → run `Key age` → delete the old key. Rotate the R2 tokens (`R2_STATE_*`, `BACKUP_R2_*`) the same day: Cloudflare → R2 → Manage API tokens |
| Back up now / prove a restore | Actions → `Database backup` → Run workflow; then `Restore test` → Run workflow (summary shows row counts) |
| Restore the database from a backup | `aws s3 cp` (or the Cloudflare R2 dashboard) the newest `db/…dump.age` from `edura-backups`, `age -d -i owner-key.txt -o db.dump file.age`. Point `SUPABASE_URL` at the new database and run the app's bootstrap first (it creates the three roles the dump's owners and grants refer to), then `pg_restore -d <new database> db.dump` as the admin, then migrate. These exact commands are the part of the recovery rehearsal (§6) that has not been run yet: record what actually worked here |
| Emergency: stop the whole platform | `Power` workflow `off`, or EC2 console → stop. A leaked CI key: IAM → user → Make inactive, then rotate |
| Restore data | Create a volume from a snapshot in ap-southeast-2a → stop server → swap the data volume (Terraform `aws_ebs_volume.data`) → start |
| Change the schedule | `infra/aws/main.tf` variables `auto_off_minutes`, `power_on_cron`, `power_on_enabled`, `power_off_cron` → push. Also change the cron in `watch.yml` (UTC = Pakistan time minus 5 h) |

### One-time setup (security baseline, 2026-11-23)

Everything below needs your hands: it creates accounts, keys or secrets, which are yours to approve. Do them in this order. Never paste a key into chat.

| # | Where | What | Why |
| --- | --- | --- | --- |
| 1 | AWS root, IAM user, GitHub, Cloudflare, Supabase | Turn on a passkey or authenticator app (MFA) on each. No access keys on the AWS root user. | A stolen password alone must not be enough. Free. |
| 2 | GitHub → Settings → Code security | Enable **Dependabot alerts**. (The API said they are off.) | Without alerts, a vulnerable package is silent. Free. |
| 3 | GitHub → Settings → Secrets | Add **`ALERT_EMAIL`** (an address you read). Delete the three unused `GCP_*` secrets. | `ALERT_EMAIL` is not set today, so the budget alarm and the new CloudWatch alarms are both off. |
| 4 | Cloudflare → R2 → Manage API tokens | Create a token with **Object Read & Write on bucket `edura-tfstate` only**. Add its Access Key ID and Secret as secrets `R2_STATE_ACCESS_KEY_ID` and `R2_STATE_SECRET_ACCESS_KEY`. | The AWS and Cloudflare workflows stop (with a clear message) until these exist. |
| 5 | Cloudflare → R2 → Manage API tokens | Create a second token with **Object Read & Write on bucket `edura-backups` only**. Secrets `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`. | Backups cannot touch Terraform state, and the reverse. |
| 6 | Your laptop | `age-keygen -o owner-backup-key.txt` and `age-keygen -o ci-test-key.txt` (`sudo apt install age`). Keep `owner-backup-key.txt` **offline** (password manager plus a printed copy); it is the only thing that opens a backup in a disaster. Add secret `BACKUP_AGE_RECIPIENTS` = the two `age1…` public lines (one per line) and secret `BACKUP_TEST_AGE_KEY` = the whole contents of `ci-test-key.txt`. | Backups are unreadable in R2 without a key. Anyone who can run workflows can also open them through the CI test key: the encryption protects the R2 copy, not GitHub. |
| 7 | Supabase → SQL editor | Run once: `GRANT app_migrator TO postgres WITH INHERIT TRUE, SET TRUE;` | Lets the backup read tables that `app_migrator` owns. Skip it if the first backup succeeds without it. |
| 8 | GitHub | **You** merge this branch to `main` (nothing is merged for you). Then run `AWS` (Run workflow). Its `infra` job creates the `edura-github-app` user and the alarms; `build` then fails once because that user has no key yet. | The user must exist before it can have a key. |
| 9 | AWS → IAM → `edura-github-app` → Security credentials | Create an access key; add secrets `AWS_APP_ACCESS_KEY_ID` and `AWS_APP_SECRET_ACCESS_KEY`. Re-run `AWS`. | The build and release jobs now run with the limited key. |
| 10 | Your inbox | Click the AWS SNS subscription confirmation link. | Until you do, alarm emails are not delivered. |
| 11 | GitHub → Actions | Run `Database backup`, then `Restore test`. Read the restore summary's row counts. | A backup nobody has restored is a hope, not a backup. |
| 12 | Supabase → Project settings | Rotate the weak database password (update `SUPABASE_URL_SYDNEY`, then run `AWS` so the server gets it), turn off the Data API. | Both already on your open list. |

After step 11, read the first `Scan infrastructure code` output in the `AWS` run. If it lists nothing you intend to keep, add `--exit-code 1` to that command in `aws.yml` so the scan blocks.

**Secret scanning looks at the current tree only.** If a key was ever committed in the past, it is still in the git history: rotate anything you are unsure about. A one-off history scan is worth running before real data: `trufflehog git file://. --only-verified` (free, run locally; not run for you).

### Domain day

When the domain is bought (registrar is your choice; about $10 a year **[U]**):

1. Widen the Cloudflare API token (`CLOUDFLARE_API_TOKEN`) to include Zone, DNS, Access, Turnstile and Tunnel edit.
2. Set repository variable `DOMAIN` (e.g. `example.com`), variable `OWNER_EMAILS` (`["you@example.com"]`) and secret `PORTAL_PATH` (the same value as `/edura/portal-path`, see "Internal portal").
3. Run `Cloudflare`. **Read the plan first**: `edge.tf` has been validated and planned offline but never applied to a live account.
4. At the registrar, set the domain's name servers to the two Cloudflare shows for the new zone.
5. Copy the tunnel token (Zero Trust → Networks → Tunnels → `edura`) into Parameter Store as `/edura/tunnel-token`, and `https://<domain>` as `/edura/site-url`. The next start of the server uses the named tunnel and the real address.
6. Confirm in Cloudflare → Security → WAF that the Free Managed Ruleset is on, and wire the Turnstile site key (output `turnstile_site_key`) into the sign-in and sign-up forms: an application change, not done yet.
7. School addresses: nothing to do. The same apply creates `*.<domain>` (DNS and tunnel route) and `up.sh` sets `SITE_DOMAIN`; every school then also opens at `https://<school-code>.<domain>`, with its own logo and name on the sign-in page. Once, run on the database: `select slug from institutions where slug in ('assets','blog','cdn','dev','docs','ftp','imap','ns1','ns2','pop','portal','smtp','staging','static','test','www','mail','api','app');` (expect no rows; these names are now refused at sign-up). If you later buy a second extension (for example `.ai` after `.com`), add it as its own zone with a redirect rule to the primary domain: the app uses one domain.
   **An organization's own domain (`edura.<their domain>`, built 2026-12-24, nothing of the below is applied yet).** An owner can also connect a domain they own (for example `zenithofficial.com`, giving `https://edura.zenithofficial.com`). Edura proves ownership itself with a TXT record `_edura-challenge.<their domain>` and refuses to serve any host it has not verified; but the wildcard above only covers `*.<your domain>`, so each connected domain needs three things Edura cannot create on someone else's domain: (a) the customer's DNS record `edura.<their domain>` CNAME to `CUSTOM_DOMAIN_TARGET` (falls back to `SITE_DOMAIN`), (b) a TLS certificate for that host, (c) a tunnel or edge route that sends the host to the web app. The usual way to get (b) and (c) is Cloudflare for SaaS custom hostnames (a fallback origin plus a custom hostname per domain, certificates issued on its own); until that is set up, a verified domain is accepted by the app but a browser cannot reach it. When you do, set `CUSTOM_DOMAIN_TARGET` to the fallback-origin hostname (not wired yet: add it next to `SITE_DOMAIN` in the `origin.env` that `infra/aws/host/up.sh` writes, and make sure the API container receives it). Own domains are off until `CUSTOM_DOMAIN_TARGET` is set: setting `SITE_DOMAIN` alone (Domain day) does NOT turn them on, on purpose, so the Branding tab never says "Connected" before (b) and (c) exist. While off, the Branding tab says "not switched on for this Edura yet" and nothing can be connected.
8. Decide file storage limits with the owner before going live (removed for now on 2026-12-02): a per-school or per-plan cap on R2 storage, and a sweep for chat files that were uploaded but never sent.


## 13. Risks and open decisions

| Risk | Mitigation |
| --- | --- |
| Single host = single point of failure | Separate data volume + daily snapshots; rebuild by Terraform in minutes; acceptable for a test system. §16 removes release downtime and recovers hung containers, but not a lost server, a full Docker or kernel failure, or a database outage |
| Quick tunnel address changes and is for testing only | Buy the domain before showing the site to schools |
| Long-lived CI keys | Admin key limited to the Terraform job; everything else on `edura-github-app`; 90-day rotation with a weekly age check; delete immediately if exposed |
| Admin key still lets any change to `aws.yml` on a pushed branch run Terraform as admin | GitHub Free cannot restrict branches or require reviews. GitHub Pro would (`environment` secrets limited to `main`). Until then: review every workflow change as if it were a production change |
| The Supabase database holds all school data and has no confirmed backups | Own nightly encrypted copy in R2 with a monthly restore test; Supabase Pro before real school data |
| Sydney is far from Pakistan | Accept for testing; move to Mumbai at the Paid stage (§2) |
| AWS account verification still pending (CloudShell blocked) | If Terraform is refused, wait for AWS's verification email and re-run |
| Free plan ends 2027-05-08 | Decision by ~2027-04-01 |

Open owner decisions: domain and registrar; email provider (for `OtpService`); **R2 key for file uploads**; when to widen the power schedule; GitHub Pro (branch protection and environment secrets); Supabase Pro. Settled by the one-time setup above: the R2 backup key. Deliberately not adopted from the Ilmiya audit (they cost real money or need a team): Kubernetes with Karpenter, NAT gateway, load balancer, multi-account setup, Tailscale, Infisical (Parameter Store does this free), paid log and alert services, a nightly drift plan (add when someone besides the owner has console access).

**File uploads (quiz images and audio, lesson media, pathway resources).** The API stores files in the R2 bucket `edura-files` through R2's S3 API. It reads `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (optionally `R2_BUCKET`, default `edura-files`) from its environment. The owner creates a key scoped to Object Read & Write on that one bucket (Cloudflare dashboard → R2 → Manage API tokens) and adds the three values to the host's secrets; this is not wired into `infra/aws/host` yet. Until it is, the production API answers uploads with `STORAGE_NOT_CONFIGURED` and every other feature keeps working. Development and tests use a local folder (`.data/files`), never R2. There is no per-organization storage limit for now (owner, 2026-12-02): only per-file size caps and upload rate limits. Storage limits are to be decided before Domain day. Chat attachments (photos, videos, documents, voice messages) use the same bucket.

## 14. References

- AWS Free plan and advanced features: https://aws.amazon.com/free/free-tier-faqs/
- Cloudflare Tunnel: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/
- R2 S3 credentials from API tokens: https://developers.cloudflare.com/r2/api/tokens/
- EventBridge Scheduler universal targets: https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-universal.html
- GitHub-hosted arm64 runners: https://docs.github.com/en/actions/reference/runners/github-hosted-runners

## 15. Dev/staging server (`infra/aws/dev/`, added 2026-12-09; own Terraform since 2026-12-12)

One environment for both developing and staging, for 1–5 people. It is a copy of production's build, kept apart where it matters.

| Item | Dev/staging | Production |
| --- | --- | --- |
| Server | `edura-dev`, t4g.small, same subnet and no-inbound security group | `edura-host`, t4g.small |
| Same code | Same images (ECR, by commit), same `compose.yml` and `up.sh` (S3 `dev/` folder) | S3 `host/` folder |
| Database | **Its own free Neon project** (`/edura-dev/supabase-url`, GitHub secret `SUPABASE_URL_DEV`): never production data | Supabase Sydney project |
| Secrets | `/edura-dev/*`, generated on its first start. Its role cannot read `/edura/*` | `/edura/*` |
| Optional services | Off unless set under `/edura-dev/` (AI, meeting video): dev has its own Gemini key, so testing cannot use up production's free quota. Meeting video is the exception to separate keys: dev's Terraform (`infra/aws/dev/meetings.tf`) copies the same `CF_REALTIME_*` / `CF_TURN_*` GitHub secrets as production into `/edura-dev/cf-*`, so the dev server holds that Cloudflare Realtime key too. Axiom logs on when the `AXIOM_TOKEN` secret is set, to the dataset `development` | On as configured; Axiom dataset `edura` |
| Power | **No schedule**: on only by hand (`Power` → `dev` → `on`). Off **3 h after every start** (`dev_auto_off_minutes`), plus its own 23:59 backstop stop (`edura-dev-power-off`) | Schedule 09:00 Mon–Sat, off after 3.5 h |
| Address | Its own domain when repository variable `DEV_DOMAIN` is set: `infra/cloudflare/dev.tf` makes the zone and the `edura-dev` tunnel, and the `Cloudflare` workflow stores `/edura-dev/tunnel-token` and `/edura-dev/site-url` and prints the name servers to set at the registrar. Without it, a quick-tunnel address shown by `Power` | Same, `/edura/…` (`DOMAIN`, Domain day) |
| Infrastructure + releases | `AWS` workflow, environment `dev`, from any branch: **dev's own Terraform** (`infra/aws/dev`, state `aws/dev.tfstate`), then build + release. It only reads what it shares with production (network, security group, image repositories, host-files bucket) and never plans production's resources | Environment `prod`, from `main`: **production's Terraform only** (`infra/aws`, state `aws/terraform.tfstate`), then build + release |
| Backups, alarms, data volume | None: nothing on it is worth keeping | As in §6–§8 |
| Cost | ≈ $2/month: 10 GB disk $0.96 always, ≈ $0.026/h while on. A forgotten server costs at most 3 h (≈ $0.08) before it stops itself | §10 |

**Bill safety (both servers).** On the AWS Free plan nothing is charged to a card **[U]** (AWS Free plan FAQ, §14): usage only spends the $100 credit, and AWS closes the account when the credit or the plan runs out (§2). The risk is using up the credit early, not a surprise bill. The guards: both servers stop themselves; `standard` CPU credits never bill bursts; no always-on paid services; and the **budget alarm at $10/month, which stays off until the `ALERT_EMAIL` secret is set** (One-time setup, step 3). Set it before using dev.

**Setting it up (owner, once, in this order):**

1. Neon → New project, **free plan, region AWS Sydney** (aws-ap-southeast-2). Done 2026-12-10: project `ancient-forest-05071424` (Postgres 18, database `neondb`, admin role `neondb_owner`).
2. Nothing to switch off: Neon has no `ensure_rls` trigger and no public Data API unless you turn it on.
3. GitHub → Secrets → `SUPABASE_URL_DEV` = the project's **direct** (not pooled) connection string for `neondb_owner` (`postgresql://neondb_owner:<password>@ep-….ap-southeast-2.aws.neon.tech/neondb?sslmode=require…`). Done 2026-12-10. The name says Supabase; any Postgres admin string works. The host trusts the system CA bundle as well as Supabase's root (up.sh).
4. Actions → `AWS` → Run workflow, environment **`dev`**. Its Terraform (`infra/aws/dev`) creates `edura-dev` (which starts once, then stops itself within 3 h) and stores the database string, then makes the first dev release. Read the plan summary first: it must delete nothing.
5. If `edura-dev` is off, `Power` → `dev` → `on`. The summary shows the address. The first start creates the app's tables in the dev database.

Neon's free compute sleeps after a few idle minutes and wakes on the next connection (the first query can take a second or two); it does not pause for a week like a free Supabase project. Dev runs Postgres 18 while production runs 17: the app supports both.

## 16. Availability: gateway, worker, watchdog (added 2026-12-12)

Three services added to the one host, chosen from what actually failed or could fail on it. Branch `feat/availability-services`.

### Problems they answer

| Before | Cause |
| --- | --- |
| Every release took the site down 10–30 s | `up -d` recreated `api` and `web` (both got the same new tag even when one had not changed); nothing in front of them held requests |
| A website-only change restarted the API, and every API release restarted web | One image tag for both; `web` lived in the `api` container's network namespace, so recreating `api` forced `web` to be recreated too |
| An API crash could leave web cut off until the next deploy | Docker does not move a container that joined another's namespace (`network_mode: service:api`) into the new namespace when that container restarts |
| A hung (not crashed) API or web stayed down until the server's next restart | Docker's `restart: unless-stopped` acts only when the process exits; an unhealthy container is just marked unhealthy |
| Migrations ran on every deploy and every boot | `up.sh` always ran `migrate` |
| A bad release stayed live | No automatic rollback; the tag pointed at the bad release even for the next boot |
| A failing webhook receiver used the API's event loop, sockets and DB pool | The webhook outbox loop ran inside the API |
| A boot failed if ECR or Docker Hub could not serve an image the server already had | `dc pull` failure stopped `up.sh` (and dev's builds count towards ECR's "keep 10") |

Considered and **not** chosen: a notification service (in-app notifications are database rows written in the same transaction; email is sent straight from the API and the internal portal to Resend), and a cache service (Redis was declined on 2026-11-26; the API's in-process `TtlCache` covers the hot reads, and a second process would not make the database, the real single point, any more available. Revisited 2026-12-23: the API now accepts an optional `REDIS_URL` for a shared read cache, with the in-process cache as the fallback; this host still runs without one until a cache container is added here). A message broker was not needed: the worker reads its queue from the database (`webhook_deliveries`, `FOR UPDATE SKIP LOCKED` leases), which already exists.

### After

```text
Cloudflare ─► tunnel ──"api:8080"──► gateway (Caddy 2.11.9, pinned)          network "edge" (alias api)
                                       │ :8080 ─► web-blue 127.0.0.1:3001 | web-green :3002   (gateway's namespace)
                                       │            └─► 127.0.0.1:4000 (gateway) ─► api-blue | api-green :4000   network "app"
                                       └ no web up for 20 s ─► maintenance page (503, Retry-After 15)
worker   (API image, node dist/worker.js) ─► Postgres: webhook_deliveries ─► HTTPS to receivers
watchdog (curl image, watchdog.sh) ─► Docker socket: restart unhealthy / stale-namespace containers; tunnel /ready
logs     (vector) ─► Axiom: every container's stdout/stderr, incl. gateway/worker/watchdog
migrate  (one-shot, only when the release's migrations or the database settings changed)
```

| Service | Responsibility | Talks to | Fails how, and what users see |
| --- | --- | --- | --- |
| **gateway** | The only entry. Sends requests to whichever API/web copy is up (`lb_policy first`), holds a request up to 20 s while none is, retries a request only if it never reached the app (or a GET after other errors; a POST is never sent twice), serves the maintenance page / a 503 problem document when nothing comes back. Owns the network namespace web lives in. Config reloaded in place, never restarted by a release | tunnel (in), web and API (out) | It is now the single path in, as the tunnel already was: pinned image, no state, `caddy reload` instead of restarts, Docker restarts it if it exits, and the watchdog then replaces web (which needs the new namespace) |
| **worker** | Sends the webhook outbox: signed POSTs, SSRF-checked, 6 attempts with 1 min → 12 h backoff, an endpoint paused after 20 failures in a row (the existing circuit breaker), leases so a killed worker loses nothing. Own pool of 2 connections. Backs off 10 s → 5 min while the database is down. Heartbeat file for Docker: stays fresh while the database is down (no restart storm), goes stale if a pass is stuck 5 min | Postgres (as `app_runtime`, under RLS per organization, exactly as the API did), receivers | Not on any request path. If it is down, deliveries wait in the table and go out when it is back. A deploy goes on (with a warning) if it does not get healthy |
| **watchdog** | Every 15 s: restarts a container Docker marks unhealthy; restarts web if it started before the gateway (stale namespace); restarts a named tunnel whose `/ready` fails for a minute (a quick tunnel is only reported, its address would change). At most 3 restarts per container per 30 min, 1 then 2 min apart, then it only logs. Does nothing while `up.sh` deploys | Docker socket, tunnel metrics | If it dies, Docker restarts it; if it is gone, the stack runs as before it existed. Holds the Docker socket (root on the host): it runs no server and reads no outside input |

Health checks are **liveness** only (`/healthz`, a static file, the heartbeat), never "is the database up": a database outage must not make the watchdog restart everything. Readiness for a release is "healthy" via `compose up --wait`, then `smoke.sh` end to end (home page 200, sign-in reaches the database).

**Database ownership.** No new tables, roles or grants. The API writes `webhook_deliveries` (the outbox, in the same transaction as the change that caused the event); the worker alone claims and updates them. Both use `app_runtime` and the tenant context (RLS), so nothing gained cross-tenant access. Meeting reminders and the recordings sweep stay in the API: they depend on the in-memory meeting rooms.

### Releases (up.sh, aws.yml)

1. **plan** reads what the server runs (`/<env>/image-tag`, now `api=<commit> web=<commit>`; a single commit still works) and `git diff`s each service's paths since its released commit: `backend database` + root package files for the API, `frontend/web ads` + root package files for web. Only those images are built. A release with no app change builds nothing.
2. **build** labels the API image `edura.migrations=<tree hash of database/ and backend/src/platform/db>`.
3. **release** (dev only) uploads this commit's `infra/aws/host/` to S3 `dev/`, so a branch's compose/up.sh/gateway is tried on dev before Terraform takes it to production. Then it records the tags and runs `edura-up`.
4. **up.sh**: `migrate` runs only if that label (plus a hash of the database settings) differs from the last run on this server; an image without the label always migrates (older releases). Then the gateway (up once, `caddy reload` after), then **blue/green per service**: if the API already runs the wanted image nothing happens; otherwise the other color starts, `--wait`s until healthy (5 min at most), and only then the old color gets SIGTERM (20 s to finish requests). Same for web. If the new color never gets healthy it is removed and the old one keeps serving. Worker, watchdog, tunnel and logs are `up -d`, which recreates them only when their own image or settings changed. No server is ever rebooted or stopped by a release.
5. **Rollback**: if the rollout or the smoke test fails, the release job puts the previous tags back and rolls out again (that is a second blue/green swap, so the site stays up). By hand: Run workflow → `rollback_to` = a commit or an `api=… web=…` pair from a run summary (the plan job checks the images are still in ECR).

**Migrations must be expand-only**, because for up to a minute the old API runs on the new schema, and a rollback runs old code on it for good. `ci.yml` (job `migrations-expand-only`) fails a PR whose new migration drops, renames or tightens (`DROP TABLE/COLUMN/FUNCTION/VIEW`, `RENAME`, `ALTER COLUMN … TYPE / SET NOT NULL`) unless the file says `-- contract: <why it is safe now>`. The usual path: add the new thing and use it in release N; drop the old one in release N+1. (6 of the first 59 migrations would have needed that line, e.g. `0056` dropping `institution_settings.bank_*`.)

### Resources (2 GiB host + 1 GiB swap)

| | Measured locally (x86, Node 22) | Limit |
| --- | --- | --- |
| api, per copy | 187–206 MB resident at idle | 384 MiB |
| web, per copy | not measured (estimate 120–180 MB **[U]**) | 384 MiB |
| worker | 99 MB with its heap flags (155 MB without); heap ~11 MB | 160 MiB |
| gateway (Caddy 2.11) | 46 MB | 64 MiB |
| watchdog | a shell and one curl every few seconds (a few MB **[U]**) | 32 MiB |
| tunnel, logs | unchanged (≈30–50 MB each **[U]**) | 128 / 96 MiB |

Steady state ≈ 0.6 GB of containers + ≈ 0.35 GB OS and Docker ≈ 1 GB, leaving ≈ 0.9 GB. A release adds one extra API copy (≈ 0.2 GB) for about a minute, then one extra web copy; the two swaps never overlap, and `migrate` runs and exits before them. CPU: the three new services are idle almost all the time (one database query every 10 s, a few local HTTP calls every 15 s); an API start costs a few seconds of one core, within the burst credits. Measure on the server after the first dev release (`docker stats --no-stream`) and lower limits if needed. If memory ever gets tight, the API can take the webhook loop back (`WEBHOOK_WORKER: "on"` on api, remove `worker`), giving back ≈ 100 MB.

### Failure scenarios (what happens now)

| Scenario | Users see | Recovery |
| --- | --- | --- |
| Release (any) | Nothing; requests during the switch wait < 1 s locally | Old copy stops only after the new one is healthy |
| New release never gets healthy | Nothing; old release keeps serving | Deploy fails → tags restored → old release recorded for the next boot |
| Release healthy but smoke test fails | Brief (the new release was live) | Automatic rollback = another blue/green swap |
| API crashes | Requests wait up to 20 s while Docker restarts it, then 503 problem document | Docker restart policy |
| API hangs (event loop, deadlock) | Requests time out | Marked unhealthy after ~30 s, watchdog restarts it |
| Web crashes or hangs | Requests wait, then the maintenance page | Docker / watchdog |
| Gateway restarts (crash, daemon restart) | A few seconds of errors | Docker restarts it; watchdog (and the next `up.sh`) replaces web, whose namespace went with it |
| Worker down or stuck | Nothing; webhooks are late | Heartbeat stale → watchdog; deliveries wait in the table |
| Database down | API answers errors; site shell still loads | Nothing restarts (liveness checks do not touch the database); worker backs off to 5 min |
| Webhook receiver down | Nothing | Retries with backoff, endpoint paused after 20 failures, its creator notified |
| ECR / Docker Hub unreachable at boot | Nothing if the server already has the images | `up.sh` uses the local images |
| Watchdog down | Nothing | Docker restarts it; the stack works without it |
| Restart loop (bad container) | That service is down | Watchdog stops after 3 restarts in 30 min and says so in Axiom |

### Tests (2026-12-12, local; no Docker access on the dev machine, AWS not touched)

- **Zero-downtime switch:** two real API copies behind the real `Caddyfile` (ports remapped), 4 clients sending GET `/readyz` and POST `/v1/auth/login` for 24 s while the live copy was stopped and a new one started twice: **170 requests, 0 failed** (codes 200/401 and the API's own 429 login limit), slowest 1.5 s. Same load against one copy restarted the old way: **36 of 86 failed** over ~4 s.
- **Held requests:** with no API copy up, a GET waited and returned **200 after 5 s** when one came back; with none coming back, **503 problem document after 20 s**; with no web up, the **maintenance page (503, Retry-After 15, no-store)**.
- **No duplicate writes:** a POST that reached a copy which then dropped the connection was **not** re-sent to the other copy.
- **Headers:** the API receives `X-Forwarded-For: <visitor>, 127.0.0.1` from the gateway's fixed address (so rate limits still see the visitor); web receives the tunnel's `Host`, `X-Forwarded-Proto: https` and `cf-connecting-ip` unchanged.
- **Worker:** connects as `app_runtime` and runs `webhook_due_institutions()`; with the database unreachable it backed off (2 passes in 36 s instead of 4) while its heartbeat stayed fresh; SIGTERM finished the pass and exited 0. Delivery logic is the existing `WebhookWorker.runOnce`, covered by the webhook tests.
- **Watchdog:** `python3 infra/aws/test/watchdog_test.py` (fake Docker API): 11/11 (restart, 1-minute and 2-minute spacing, give up after 3 and say so once, old restarts forgotten, quiet during a deploy, stale deploy marker ignored, stale web replaced, named tunnel restarted, quick tunnel only reported, healthy stack untouched).
- **Blue/green logic:** `bash infra/aws/test/up_swap_test.sh` (Docker stubbed): 7/7.
- **Config:** `caddy validate`, `docker compose config`, `terraform validate` + `fmt`, `bash -n`/`sh -n`, workflow YAML parse.
- **Not tested yet:** the whole stack in Docker on the arm64 server, real memory there, the one-time move from the old layout. That is the dev step below.

### Rolling it out

The dev release needs one IAM grant that only a production Terraform run can apply, so the order is:

1. **Owner:** merge the small grant PR (`infra/aws/ci-access.tf`: `s3:PutObject` on `edura-host-*/dev/*` for `edura-github-app`), then Run workflow **AWS → prod from `main`** (an ordinary production release of `main`, plus the grant).
2. **Dev:** Power → dev → on; Run workflow **AWS** on branch `feat/availability-services` with environment **dev**. The first run moves dev from the old layout: gateway starts (taking the `api` alias), API and web start as `-blue` beside the old containers, then the old `api`/`web` are removed. The tunnel is not restarted, so dev's address stays.
3. **Check on dev:** smoke test green; `docker ps` shows `gateway api-blue web-blue worker watchdog tunnel logs`; `docker stats --no-stream`; release again with a web-only change and confirm `api: unchanged` in the output and that `api-blue` kept its uptime; `docker kill --signal STOP edura-api-blue-1` (freeze) and watch the watchdog restart it within ~1 min; `docker restart edura-gateway-1` and watch web come back; Axiom shows `gateway`, `worker`, `watchdog`.
4. **Production (owner approval):** merge the PR, Run workflow **AWS → prod from `main`**. Terraform uploads the new host files, then the release does the same one-time move as on dev. Expect one short blip when the old containers are removed (the tunnel's open connections to the old `api` drop and reconnect). Prod's quick tunnel is not restarted, so its address does not change.
5. **Undo:** revert the PR and Run workflow AWS → prod from `main`. The old release job records a single commit, which the old `up.sh` reads, and its `--remove-orphans` takes the new containers away (with the old 10–30 s restart).

### Internal portal (staff sign-in, on the servers since 2026-12-28)

`portal` runs `portal-main.js` from the API image on `127.0.0.1:4100`, inside the gateway's network namespace, and `web` forwards the portal's address to it. It is the only running service with the platform database role (`run/portal.env`).

- **Address:** `/edura-dev/portal-path` or `/edura/portal-path`: `internalportal`, a hidden `_…` path (12+ characters), or `off`. **Dev** is on at `/internalportal` without the parameter; **production** stays off until it is set. A guessable address leaves password + emailed code + authenticator (and the sign-in rate limit) as the protection, so put Cloudflare Access in front on production (`edge.tf`, secret `PORTAL_PATH` = the same value).
- **Needs email:** `resend-api-key` in the same folder (GitHub secret `RESEND_API_KEY_DEV`, else `EDURA_RESEND_API`; production: `RESEND_API_KEY`). Without it the sign-in page shows but the process is not started. Resend's test sender delivers only to the Resend account owner's address; set `MAIL_FROM` on a verified domain for anyone else.
- **Sender (dev, set up 2026-12-28):** `zeenatofficials.shop` is verified in Resend (region us-east-1) and repository variable `MAIL_FROM_DEV` is `Edura <no-reply@zeenatofficials.shop>`, so codes reach any address. Its four DNS records (`resend._domainkey` TXT, `send` MX and TXT, `rsend` CNAME) were added in Cloudflare through its API and are not in Terraform: keep them.
- **Accounts** (no sign-up): in a Session Manager shell on the server, `sudo docker exec -it edura-portal-1 node dist/portal-add-staff.js you@example.com "Your Name"`. It prints a generated password once; running it again resets the password and authenticator.
- **Releases:** replaced on every run of `up.sh`. A portal that does not start warns and never holds back a release. The watchdog restarts it like `web`.

### WhatsApp gateway (optional, added 2026-12-27)

`whatsapp-gateway` sends the sign-in codes from an ordinary WhatsApp number (`tools/whatsapp-gateway`: third-party OpenWA-OTP plus Edura's patch, an unofficial client that WhatsApp's rules prohibit, so the number can be banned).

- **Reach:** its own Docker network `whatsapp`, shared only with `api-blue`/`api-green`. No published port; no access to web, the gateway (Caddy), the tunnel or the database credentials. It reaches the internet (WhatsApp).
- **State:** volumes `whatsapp-session` (the linked session: whoever has it can use the number) and `whatsapp-data`, on the server's encrypted root disk. Not snapshotted; a replaced server is linked again.
- **On and off:** `sudo bash /opt/edura/whatsapp.sh link|test|on|off|status` in a Session Manager shell. It keeps `whatsapp-admin-password` and `whatsapp-gateway-key` (SecureString) and `whatsapp-codes` in Parameter Store. The container runs only while the password exists.
- **Releases:** its image is `edura-api:whatsapp-<tree hash of tools/whatsapp-gateway>` (so no new repository or IAM grant), built by its own job when ECR does not have it; `image-tag` carries `whatsapp=<hash>`. A failed build, pull or start warns and never holds back a release. It counts towards ECR's "keep 10" for `edura-api`.
- **Settings reach the API:** `up.sh` now replaces the API (blue/green) whenever its settings differ from what the last swap started with, not only when the image or address changed.
- **Memory:** about 125 MB measured with no number linked, 134 MB peak on a developer machine with one linked.
- **Logs:** only its start, connect and start-failure lines are shipped to Axiom.

### What this does not fix

- One server: a lost instance, a full disk, Docker or the kernel failing still takes everything down (§13). Two hosts behind a load balancer is the Paid-stage step (§11).
- The database (Supabase) is the real single point; nothing here makes it more available.
- In-memory state is per API copy: during the ~1 minute two copies overlap, a live chat message or meeting event sent on one copy is not pushed to people connected to the other, and in-process rate-limit counters start fresh on the new copy (as they did on every restart before).
- Long-lived connections (live chat, meetings) are cut when their copy stops; browsers reconnect by themselves, as they did after every restart before.
- The gateway is a new hop on the single path, kept simple (pinned, no state, reloaded not restarted).
- The watchdog's Docker socket is root on the host.
