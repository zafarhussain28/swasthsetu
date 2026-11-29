---
trigger: model_decision
description: Apply when writing or reviewing any code, tests, dependencies, git commits, or project structure.
---

# Code quality rules

**Stack (fixed; do not swap without a MEMORY.md decision):** React 18 + Vite + TypeScript (strict) + Tailwind + Dexie + i18next + vite-plugin-pwa (web); FastAPI + SQLAlchemy 2 + Alembic + Pydantic v2 (api); PostgreSQL (Supabase free tier in deploy, SQLite allowed for local dev only if schema stays compatible); pytest, Vitest, Playwright.

1. TypeScript `strict: true`, no `any` without a comment. Python fully type-hinted, `ruff` + `mypy` clean.
2. Small modules, one responsibility. Business rules live in domain modules (`triage/`, `episodes/`, `policy/`), not in route handlers or React components.
3. **Care episode state changes only through the state machine** in `apps/api/app/episodes/state_machine.py`. No direct status writes.
4. Dependencies: only free/open-source. Pin exact versions. Prefer versions older than 14 days. Justify each new dependency in the PR/commit message. No telemetry/analytics SDKs.
5. Tests first for: triage engines, state machine, policy/authorization, sync idempotency, prescription immutability, message builder. Target ≥ 90% coverage on those modules.
6. Every API endpoint has a Pydantic schema, an authorization policy, an audit hook, and tests including the IDOR case.
7. Errors: typed error codes, user-safe messages (i18n keys), no stack traces to clients, no PHI in messages.
8. Accessibility: WCAG 2.1 AA, 48px touch targets, visible focus, labels on all inputs, reduced-motion respected, colour never the only signal.
9. Git: small commits, conventional messages (`feat:`, `fix:`, `test:`, `docs:`), one task ID per commit where possible.
10. Don't build speculative features. If it isn't in `docs/02_PRD.md` or `TASKS.md`, add it to `MEMORY.md → Open questions` and ask.
11. Keep docs in sync: when behavior changes, update the relevant `docs/` file in the same change.
