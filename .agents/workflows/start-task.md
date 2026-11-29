---
description: Start the next task from TASKS.md with the correct context and a plan
---

1. Open `TASKS.md` and select the first unchecked task whose dependencies are all checked.
2. Read `AGENTS.md`, `MEMORY.md`, and the `docs/` file(s) named in the task's "Spec" field.
3. Write a plan: files to create/change, tests to add, risks, and which rules in `.agents/rules/` apply.
4. If the task touches triage, authorization, the data model, or prescription handling, **stop and present the plan for approval** before coding.
5. Implement in small steps. Run `/verify` at the end.
6. Update `TASKS.md` (tick), `MEMORY.md` (change log + any new decision), and the relevant `docs/` file if behavior changed.
