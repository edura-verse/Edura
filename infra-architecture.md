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

- **Database connection:** the owner puts the Supabase admin connection string (Project Settings → Database → Connection string → **Session pooler**, with the database password) into Parameter Store as `/edura/supabase-url` (`SecureString`), by hand in the AWS console. It never passes through GitHub. Since 2026-11-26 the project is `bsuvhhrghyoxoeihlozm`, PostgreSQL 17 in **ap-southeast-2 (Sydney)**, next to the host (moved by a one-off workflow, removed after use and kept in git history; GitHub secret `SUPABASE_URL_SYDNEY`, which deploys and backups read). The old project `fdhuubjwmnplysbucvva` in ap-northeast-2 (Seoul) is still secret `SUPABASE_URL`, read-only for the app, to be paused. The Sydney project switches row-level security on for every new `public` table (event trigger `ensure_rls`): a table meant to be global must have it switched off again, or the trigger disabled; bootstrap adds a SQL `uuidv7()` on servers older than 18. The **direct** host `db.<ref>.supabase.co` is **IPv6-only** and the EC2 host has no IPv6, so only the session pooler (`aws-1-ap-southeast-2.pooler.supabase.com:5432`, IPv4, logins `role.<ref>`) works. Supabase's web API keys are not used: the app talks to PostgreSQL directly, and bootstrap takes the `public` schema away from Supabase's API roles. Turning the Data API off in Supabase project settings closes it twice.
- **AI provider (optional):** Rahbar's language model is Amazon Bedrock, called from the API with a Bedrock API key. The key is made by Terraform (`infra/aws/ai.tf`): an IAM user `edura-bedrock` that may only invoke the listed models, its Bedrock API key (valid 365 days), and the key stored in Parameter Store as `/edura/bedrock-api-key` (`SecureString`). Nobody handles the key and it never passes through GitHub; like the database string, its value also sits in the Terraform state in R2. It is **off until the repository variable `BEDROCK_AI` is `true`** and the AWS workflow has run. `/edura/ai-model` (`String`, optional, by hand) picks the model. `up.sh` writes both into the API's environment at each start. To rotate the key, raise `bedrock_key_serial` in `ai.tf` and run the AWS workflow with "allow destroy"; to switch AI off, set `BEDROCK_AI` to `false` and do the same. On the Free plan only models served inside ap-southeast-2 can be called (no cross-Region inference profiles): Amazon Nova Micro and Nova Lite qualify, Claude Haiku does not until the account is on a paid plan **[U]**. Usage and estimated cost: owner portal → AI usage.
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
push (app or infra/aws) ─► infra:   [admin key] Trivy IaC scan → terraform apply (state: R2 edura-tfstate/aws/)
                         ─► build:   [app key] arm64 runner (native) → docker build api + web → Trivy → push ECR :<commit>
                         ─► release: [app key] /edura/image-tag = <commit>
                                     server on  → SSM Run Command edura-up → .github/scripts/smoke.sh (home 200, sign-in 4xx)
                                     server off → picked up at next power-on

other workflows:  ci.yml (every PR: secret scan, lint, types, drift, tests, build, `pnpm audit`)
                  backup.yml (nightly) · restore-test.yml (monthly) · watch.yml (09:45 Mon-Sat) · keys.yml (weekly)
                  power.yml / power-off-now.yml · cloudflare.yml (infra/cloudflare)
```

- Only the `infra` job holds the admin AWS key. Terraform state credentials are an R2 token scoped to one bucket (`R2_STATE_*`) and are passed only in `backend.hcl`, so they never collide with the AWS keys.
- Scheduled workflows (`backup`, `restore-test`, `watch`, `keys`) run **only from the default branch**, so they start once this is merged to `main`. Until then use the manual "Run workflow" button, which also appears only for files on `main`.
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
| Try a branch on dev/staging | Actions → `AWS` → Run workflow → pick the branch, environment `dev`. Builds and releases that branch to `edura-dev` (no Terraform). If dev is off, it starts on that release at the next `Power` → `on` . **The branch must contain the 2026-12-09 dev/staging change** (merge `main` into it first): the form uses the branch's own `aws.yml`, and an older one has no `environment` choice and releases to **production** |
| Find the site address | Deploy/Power workflow summary, or Parameter Store `/edura/public-url` |
| Shell on the server | EC2 console → `edura-host` → Connect → Session Manager |
| Logs | Session Manager → `sudo docker compose -f /opt/edura/compose.yml logs -f api web` |
| Redeploy current release | Session Manager → `sudo /usr/local/bin/edura-up` |
| Rotate the CI keys (every 90 days; `keys.yml` warns at 75) | For each of `edura-github-deploy` (secrets `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) and `edura-github-app` (`AWS_APP_*`): IAM → user → Security credentials → create new key → `gh secret set` both secrets → run `Key age` → delete the old key. Rotate the R2 tokens (`R2_STATE_*`, `BACKUP_R2_*`) the same day: Cloudflare → R2 → Manage API tokens |
| Back up now / prove a restore | Actions → `Database backup` → Run workflow; then `Restore test` → Run workflow (summary shows row counts) |
| Restore the database from a backup | `aws s3 cp` (or the Cloudflare R2 dashboard) the newest `db/…dump.age` from `edura-backups`, `age -d -i owner-key.txt -o db.dump file.age`. Point `SUPABASE_URL` at the new database and run the app's bootstrap first (it creates the three roles the dump's owners and grants refer to), then `pg_restore -d <new database> db.dump` as the admin, then migrate. These exact commands are the part of the recovery rehearsal (§6) that has not been run yet: record what actually worked here |
| Emergency: stop the whole platform | `Power off now`/`Power` workflow `off`, or EC2 console → stop. A leaked CI key: IAM → user → Make inactive, then rotate |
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
2. Set repository variable `DOMAIN` (e.g. `example.com`), variable `OWNER_EMAILS` (`["you@example.com"]`) and secret `PORTAL_PATH` (the server's hidden owner-portal path).
3. Run `Cloudflare`. **Read the plan first**: `edge.tf` has been validated and planned offline but never applied to a live account.
4. At the registrar, set the domain's name servers to the two Cloudflare shows for the new zone.
5. Copy the tunnel token (Zero Trust → Networks → Tunnels → `edura`) into Parameter Store as `/edura/tunnel-token`, and `https://<domain>` as `/edura/site-url`. The next start of the server uses the named tunnel and the real address.
6. Confirm in Cloudflare → Security → WAF that the Free Managed Ruleset is on, and wire the Turnstile site key (output `turnstile_site_key`) into the sign-in and sign-up forms: an application change, not done yet.
7. School addresses: nothing to do. The same apply creates `*.<domain>` (DNS and tunnel route) and `up.sh` sets `SITE_DOMAIN`; every school then also opens at `https://<school-code>.<domain>`, with its own logo and name on the sign-in page. Once, run on the database: `select slug from institutions where slug in ('assets','blog','cdn','dev','docs','ftp','imap','ns1','ns2','pop','portal','smtp','staging','static','test','www','mail','api','app');` (expect no rows; these names are now refused at sign-up). If you later buy a second extension (for example `.ai` after `.com`), add it as its own zone with a redirect rule to the primary domain: the app uses one domain.
8. Decide file storage limits with the owner before going live (removed for now on 2026-12-02): a per-school or per-plan cap on R2 storage, and a sweep for chat files that were uploaded but never sent.


## 13. Risks and open decisions

| Risk | Mitigation |
| --- | --- |
| Single host = single point of failure | Separate data volume + daily snapshots; rebuild by Terraform in minutes; acceptable for a test system |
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

## 15. Dev/staging server (`infra/aws/dev.tf`, added 2026-12-09)

One environment for both developing and staging, for 1–5 people. It is a copy of production's build, kept apart where it matters.

| Item | Dev/staging | Production |
| --- | --- | --- |
| Server | `edura-dev`, t4g.small, same subnet and no-inbound security group | `edura-host`, t4g.small |
| Same code | Same images (ECR, by commit), same `compose.yml` and `up.sh` (S3 `dev/` folder) | S3 `host/` folder |
| Database | **Its own free Neon project** (`/edura-dev/supabase-url`, GitHub secret `SUPABASE_URL_DEV`): never production data | Supabase Sydney project |
| Secrets | `/edura-dev/*`, generated on its first start. Its role cannot read `/edura/*` | `/edura/*` |
| Optional services | Off unless set under `/edura-dev/` (AI, meeting video, Axiom logs): no Bedrock spend from testing | On as configured |
| Power | **No schedule**: on only by hand (`Power` → `dev` → `on`). Off **3 h after every start** (`dev_auto_off_minutes`), plus the 23:59 backstop stop shared with production | Schedule 09:00 Mon–Sat, off after 3.5 h |
| Address | Its own domain when repository variable `DEV_DOMAIN` is set: `infra/cloudflare/dev.tf` makes the zone and the `edura-dev` tunnel, and the `Cloudflare` workflow stores `/edura-dev/tunnel-token` and `/edura-dev/site-url` and prints the name servers to set at the registrar. Without it, a quick-tunnel address shown by `Power` | Same, `/edura/…` (`DOMAIN`, Domain day) |
| Releases | `AWS` workflow, environment `dev`: build + release only, from any branch. **Never runs Terraform**, so an old or experimental branch cannot change the shared infrastructure | Environment `prod`, from `main`: Terraform for both servers, then build + release |
| Backups, alarms, data volume | None: nothing on it is worth keeping | As in §6–§8 |
| Cost | ≈ $2/month: 10 GB disk $0.96 always, ≈ $0.026/h while on. A forgotten server costs at most 3 h (≈ $0.08) before it stops itself | §10 |

**Bill safety (both servers).** On the AWS Free plan nothing is charged to a card **[U]** (AWS Free plan FAQ, §14): usage only spends the $100 credit, and AWS closes the account when the credit or the plan runs out (§2). The risk is using up the credit early, not a surprise bill. The guards: both servers stop themselves; `standard` CPU credits never bill bursts; no always-on paid services; and the **budget alarm at $10/month, which stays off until the `ALERT_EMAIL` secret is set** (One-time setup, step 3). Set it before using dev.

**Setting it up (owner, once, in this order):**

1. Neon → New project, **free plan, region AWS Sydney** (aws-ap-southeast-2). Done 2026-12-10: project `ancient-forest-05071424` (Postgres 18, database `neondb`, admin role `neondb_owner`).
2. Nothing to switch off: Neon has no `ensure_rls` trigger and no public Data API unless you turn it on.
3. GitHub → Secrets → `SUPABASE_URL_DEV` = the project's **direct** (not pooled) connection string for `neondb_owner` (`postgresql://neondb_owner:<password>@ep-….ap-southeast-2.aws.neon.tech/neondb?sslmode=require…`). Done 2026-12-10. The name says Supabase; any Postgres admin string works. The host trusts the system CA bundle as well as Supabase's root (up.sh).
4. After this is merged to `main`: Actions → `AWS` → Run workflow on `main`, environment **`prod`**. Its Terraform creates `edura-dev` (which starts once, then stops itself within 3 h) and stores the database string. Read the plan summary first: it must delete nothing.
5. Actions → `AWS` → Run workflow, environment `dev`: the first dev release. If `edura-dev` is off, `Power` → `dev` → `on`. The summary shows the address. The first start creates the app's tables in the dev database.

Neon's free compute sleeps after a few idle minutes and wakes on the next connection (the first query can take a second or two); it does not pause for a week like a free Supabase project. Dev runs Postgres 18 while production runs 17: the app supports both.
