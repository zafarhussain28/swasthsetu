---
description: Run all checks (lint, types, unit, golden triage parity, API tests) before marking a task done
---

1. Install dependencies if needed
```
pnpm install
cd apps/api && pip install -r requirements.txt
```
2. Lint and type check
```
pnpm lint && pnpm typecheck
cd apps/api && ruff check . && mypy app
```
3. Unit tests
```
pnpm test
cd apps/api && pytest -q
```
4. Triage parity: both engines must pass every scenario in `data/scenarios/` with identical output
```
pnpm test:golden
cd apps/api && pytest -m golden -q
```
5. If the task touched offline, sync, or the worker app, run the offline suite
```
pnpm test:e2e --grep @offline
```
6. If the task touched auth, policy, or any endpoint with IDs, confirm IDOR tests exist and pass.
7. Report results. If anything fails, fix it before ticking the task in `TASKS.md`.
