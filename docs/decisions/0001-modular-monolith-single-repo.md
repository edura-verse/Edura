# ADR-0001: Modular monolith in a single repository

Status: Proposed · Date: 2026-11-05

## Context

Personal GitHub account (no organisation), small team, many bounded contexts, strong need for transactional consistency (fees, results, attendance + notifications outbox).

## Decision

One repository (`education-platform`), pnpm workspaces. One NestJS backend package with module boundaries enforced by dependency rules, run as two processes (`api`, `worker`). Two Next.js apps (`web`, `platform-admin`). Shared Zod contracts package.

## Alternatives

- **Microservices / multiple repos**: rejected; operational cost and distributed transactions with no scaling need; violates the single-repo constraint.
- **Five separate portal apps**: rejected; duplicated shell/auth/build. Only platform-admin is separate (security boundary).

## Consequences

Simple deploy and refactoring; module boundaries need active enforcement (dependency-cruiser in CI). Extraction later is possible because modules own their tables and communicate through exported services/events.
