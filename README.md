# Edura

Multi-tenant Education Management SaaS for schools, colleges and academies, launching in Pakistan. Private repository (`education-platform`), proprietary.

**Status: the MVP modules and the learning platform (online quizzes, course content and pathways, points, badges and revision, discussions and messages, early literacy) are built; see [docs/superpowers/specs/2026-11-18-learning-engine-design.md](docs/superpowers/specs/2026-11-18-learning-engine-design.md) for what is and is not done.**

```bash
corepack enable && pnpm install
pnpm test                 # backend: real PostgreSQL 18 (embedded locally, service container in CI); web: components in jsdom
docker compose up --build # api on :4000 (Docker path not yet verified on this machine)
```

| Document                                                     | Contents                                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| [docs/product-requirements.md](docs/product-requirements.md) | Vision, personas, feature matrix (MVP / Phase 2 / Future), acceptance criteria, open questions |
| [docs/competitor-analysis.md](docs/competitor-analysis.md)   | Moodle, Canvas, Google Classroom, PowerSchool, Fedena; differentiation                         |
| [docs/architecture.md](docs/architecture.md)                 | Final repo structure, backend/tenant design, conventions, testing strategy                     |
| [docs/database-design.md](docs/database-design.md)           | Entities, relationships, constraints, RLS rules                                                |
| [docs/security.md](docs/security.md)                         | AuthN/AuthZ, roles, privacy, threats                                                           |
| [docs/subscription-model.md](docs/subscription-model.md)     | Per-student pricing in PKR, billing rules (awaiting approval), lifecycle, retention            |
| [docs/security-audit.md](docs/security-audit.md)             | Security review of the code: findings, fixes, residual risks                                   |
| [docs/api-errors.md](docs/api-errors.md)                     | Standardized API error codes (kept in sync with the catalog by a test)                                    |
| [docs/roadmap.md](docs/roadmap.md)                           | Milestones, estimates, risks, dependencies                                                     |
| [cloud.md](cloud.md)                                         | Local development (current) and future staging/production plans, costs in PKR                  |
| [docs/decisions/](docs/decisions/)                           | Architecture decision records                                                                  |
