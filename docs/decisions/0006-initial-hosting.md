# ADR-0006: Future hosting direction (deferred): Hetzner VM + managed Postgres + Cloudflare

Status: **Deferred. Future direction only; local development is the only active environment.** Nothing is provisioned, purchased or deployed, and any of it requires the owner's explicit approval · Date: 2026-11-05

## Decision

Docker Compose + Caddy on a Hetzner CPX VM (EU, from €19.99/month for 2 vCPU/4 GB), managed PostgreSQL 18 on Neon (Launch), Cloudflare for DNS/CDN/WAF and R2 storage, GitHub Actions + GHCR for CI/CD. Full reasoning, comparison and costs in `cloud.md`.

## Alternatives

Vercel + managed everything (simpler, costlier, lock-in; Hobby is non-commercial, Pro $20/mo + usage), Fly/Railway/Render (easier ops, higher unit cost), AWS (best scale/compliance, highest cost/complexity), self-hosted Postgres (cheapest, you own backups).

## Consequences

Lowest cost with a clean growth path (second node + Redis, replicas, silo DBs). Operating a VM is our responsibility (patching, firewall, deploys), mitigated by automation and runbooks. Single region/VM caps pilot availability at ≈ 99.5%.
