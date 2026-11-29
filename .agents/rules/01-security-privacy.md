---
trigger: always_on
---

# Security and privacy rules (always on)

1. **Authorize on the server, on every request, by relationship.** Role alone is never enough. A doctor sees only cases routed to them; a worker only patients assigned to them; a patient only their own data; admin never sees individual patient records. Use the central policy functions in `apps/api/app/policy/`; never write ad-hoc checks in route handlers.
2. **No direct database access from the browser.** The frontend talks only to the FastAPI backend. Database tables have row-level security enabled with deny-all for anon/authenticated roles; the backend uses its own connection.
3. **IDOR tests are mandatory.** For every endpoint that takes an ID, add a test where a user of the right role but wrong relationship gets 403/404.
4. **Audit everything sensitive.** Every read or write of patient data, every login, every approval/suspension, every automated decision writes an `audit_events` row (actor, action, object, time, rule id). Audit rows are append-only.
5. **No PHI in logs, URLs, error messages, analytics events, or notification previews.** Use opaque IDs. Lock-screen/SMS preview text is generic ("Your care update is ready").
6. **Secrets** only from environment variables. Never commit keys. `.env.example` contains placeholders only.
7. **Tokens:** access token 15 min, refresh token rotation, httpOnly + SameSite cookies for web. Worker PWA offline access is gated by a local PIN and a maximum offline window from config.
8. **Passwords:** argon2id (or bcrypt cost ≥ 12). Rate-limit login and OTP endpoints. Lockout with step-up re-verification.
9. **Audio and files:** private storage, signed URLs that expire in minutes, never public.
10. **Data minimisation:** do not collect Aadhaar or unnecessary identifiers. Collect only fields listed in `docs/04_DATA_MODEL.md`.
11. **Consent** is captured at registration (text shown in the patient's language, with worker confirmation). Withdrawal closes access automatically.
12. **Synthetic data only** in dev, tests, and demo. Seed doctors/facilities are labelled `demo`.
13. **Admin has no PHI access and no clinical edit rights.** Admin actions on policy and accounts require re-authentication and are audited.
14. Validate all input with schemas (Pydantic / Zod). Reject unknown fields. Parameterised queries only.
