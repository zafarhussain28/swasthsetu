# 09 — Design System and UX

## 1. Design intent

SwasthSetu is used by a worker standing in a village under sun, with one hand free, and by a doctor triaging dozens of cases. The design must be **calm, legible, fast, and unambiguous**. The one memorable element is the **Triage Result band**: a full-width, high-contrast colour band with a large word, an icon and the reasons — unmistakable at arm's length. Everything else stays quiet.

Not a SaaS template: no gradient washes, no identical card grids everywhere, no all-caps eyebrow labels on every heading. Structure (dividers, bands, numbering) is used only where it carries meaning (e.g., numbered steps in the intake wizard, because it *is* a sequence).

## 2. Tokens

### Colour (light; define dark variants as CSS variables)
| Token | Hex | Use |
|---|---|---|
| `--ink` | `#13262B` | primary text |
| `--ink-soft` | `#44585E` | secondary text |
| `--paper` | `#F3F7F7` | app background (cool, not cream) |
| `--surface` | `#FFFFFF` | panels |
| `--line` | `#D3DEDF` | borders |
| `--brand` | `#0B5F68` | primary actions, links (deep teal) |
| `--brand-ink` | `#FFFFFF` | text on brand |
| `--accent` | `#E0A100` | highlight, focus ring complement (amber-gold) |
| `--red` / `--red-bg` | `#B3261E` / `#FDECEA` | RED / emergency |
| `--yellow` / `--yellow-bg` | `#8A5A00` / `#FFF4D6` | YELLOW (text-safe dark amber on light fill) |
| `--green` / `--green-bg` | `#1F6B3A` / `#E7F4EA` | GREEN |
| `--info` | `#1B5E9B` | neutral info |

Triage bands use **solid fills with white/ink text meeting ≥ 4.5:1**, plus icon and word (never colour alone): RED `#B3261E` + octagon-alert icon + "EMERGENCY"; YELLOW `#F2B600` with ink text + triangle-alert + "SEE DOCTOR TODAY"; GREEN `#1F6B3A` + check-circle + "ROUTINE CARE". Labels come from i18n in all three languages.

Dark mode: same semantics, adjusted lightness; test contrast.

### Typography
- Family: **Noto Sans** (Latin) + **Noto Sans Devanagari** + **Noto Sans Telugu**, one family system so scripts harmonise. Locally bundled WOFF2.
- Scale (rem): 0.875 / 1 / 1.125 / 1.375 / 1.75 / 2.25. Body 1rem (16px) minimum on worker app; vitals numerals 2–2.25rem, semibold, `font-variant-numeric: tabular-nums`.
- Line-height: 1.5 for Latin, 1.6 for Devanagari/Telugu. Line length ≤ 70 characters.
- Weights: 400, 500, 600, 700 only.
- Sentence case. No all-caps labels (the RED/YELLOW/GREEN band words are the single exception for emergency prominence).

### Spacing, shape, elevation
- 4-px base; spacing scale 4/8/12/16/24/32/48.
- Radius: 6 (inputs), 10 (panels), 999 (chips). Differentiate by role, not one radius everywhere.
- Elevation: almost flat; borders over shadows. One shadow level for overlays.
- Touch targets ≥ 48×48 px; spacing between targets ≥ 8 px.

### Motion
Minimal. Respond to user actions only (expand, confirm, sync progress). One orchestrated moment: the triage band reveal (≤ 250 ms). Respect `prefers-reduced-motion`.

### Icons
lucide-react. Pair every icon with a text label in the worker app. Symptom icons are a custom set built from lucide + simple SVGs; each has an accessible name in 3 languages.

## 3. Global components

- **Header:** app name, role, **language switcher (EN | हिं | తె)**, Online/Offline chip, Pending-sync chip, menu. Persistent red **Emergency** button on worker screens.
- **Status chips:** Online, Offline, Syncing, Pending N, Synced, Needs review.
- **Wizard:** step bar "Step 3 of 5" with step names; Back/Next; autosave; one primary action per screen.
- **Form fields:** visible labels, units, helper text, validation messages in plain language, numeric keypad for numbers, large steppers for vitals.
- **Banner:** safety "Decision support only. Not a diagnosis." on triage results and doctor case view.
- **Empty/error/loading states:** every screen defines all three; errors say what happened and what to do; empty states point to the next action.
- **Toasts** keep names consistent with actions ("Prescription submitted").
- **Machine-text label:** "Machine transcript — may contain errors".

## 4. Worker app (mobile-first, 360–430 px)

Bottom nav: **Home · Patients · Tasks · Inbox · Me**.

1. **Home:** big "New patient visit" button; today's tasks count; pending sync; emergency button.
2. **Register:** name, sex, age, village (searchable list), phone (+ owner: self/family/ASHA, shared phone toggle), preferred language, allergies, pregnancy. Dedupe suggestion list.
3. **Consent:** text in patient's language; "Read aloud" helper; Agree / Decline recording / Decline all.
4. **Intake wizard:**
   - Step 1 Complaint: audio-language selector (Hindi | Telugu | Not sure), big record button, timer, level meter, playback, re-record, clip list; symptom icon grid; optional text.
   - Step 2 Danger signs: one question per screen? **No** — a compact list of icon rows with Yes / No / Not sure, 8–10 items, grouped by pathway; fast thumb use.
   - Step 3 Vitals: pulse, BP (sys/dia), SpO2, temperature (°C/°F toggle), breathing rate (helper: "count breaths for 30 seconds ×2"), consciousness (AVPU buttons), on oxygen toggle; "Not measured" with reason per field; validation inline; **critical reading → provisional banner immediately**.
   - Step 4 Review: summary, edit links, Submit.
5. **Triage result:** full-width band (colour + icon + word), reasons list (top 5, expand for all), what to do now (protocol card), buttons: Continue / Emergency actions (RED) / Re-assess in 30 min. Safety banner.
6. **Emergency screen (RED):** red page; reasons; **Call 108**, **Call 112** (large); nearest emergency-capable facility card (name, ≈ km straight-line, call, open map); second option nearest PHC; waiting instructions; "Share location" explicit; "Cancel — false alarm" (reason). Works fully offline.
7. **Tasks:** list sorted by priority; task detail with evidence (mark done / patient-reported / verified), call patient, nearest alternative.
8. **Inbox:** messages (3-language block + prescription block). Mark "told patient".
9. **Facility finder:** list by distance, filter type; map optional (online); "Report unavailable/wrong info".
10. **Sync center:** queue by priority, per-item status, retry, storage usage, last sync.

## 5. Doctor dashboard (desktop-first, responsive)

- **Queue** (table; card list on phones): columns priority chip, patient (name, age/sex), village, complaint (top symptoms), NEWS2, waiting time, worker, status, audio icon, "incomplete" flag. Tabs: Emergency · New · In review · Prescribed · Escalated · Follow-up due. RED pinned with banner + sound + browser notification; severity upgrade animates the row once and shows "Severity upgraded: reason".
- **Case view** (3 zones): left patient/triage/allergies/pregnancy; middle vitals (with previous readings), audio player (per clip), transcript labelled, danger-sign answers, history timeline; right prescription form, override severity (reason), escalate to specialist, release case.
- **Prescription form:** free text (large, language-agnostic font stack), structured tests (select), follow-up date, advice notes; preview shows exactly what the patient receives incl. the 3-language wrapper and footer; **Submit locks** with confirmation; amend creates a new version with a "what changed" note.
- **Availability:** on-duty toggle, weekly slots.
- **Registration/status screens** with automatic-decision explanations.

## 6. Patient page (mobile web, simple)

First screen answers **"What do I need to do next?"**: one card with the next step, place, distance, date, buttons [Details] [Ask ASHA for help]. Below: progress ("3 of 6 steps done"), My medicines, My tests, Appointments, Timeline, Messages (3-language), Who viewed my record, Consent. Big type, minimal navigation, 3-language header switcher. No clinical numbers wall.

## 7. Admin console (desktop)

- **Needs attention** first (exceptions list with suggested action and one-click resolve).
- **Analytics:** care-completion rate, time-to-care, drop-off, recovery rate, referral/diagnostic/follow-up completion, offline sync success, village-level counts (cells < 5 shown as "<5"). Charts: simple bar/line (recharts), no 3D, labelled axes; tables alongside charts for accessibility.
- **Facilities:** table + edit capability tags/hours/availability.
- **Roster:** CSV upload, validation preview, invite code generation status.
- **Policy:** key/value editor with descriptions and re-auth prompt.
- **Audit/anomaly summaries** (aggregated; no patient content).

## 8. Accessibility

WCAG 2.1 AA; focus rings 3 px (`--accent` on dark / `--brand` on light, ≥ 3:1); semantic HTML; ARIA only where needed; screen-reader labels for icons; no colour-only meaning; support 200% zoom; error summaries; form labels linked; skip links; `prefers-reduced-motion`; time-based content (timers) has non-visual equivalent.

## 9. i18n layout rules

Allow 40% longer strings; wrap, don't truncate safety text; no fixed-width buttons; test Telugu stacked consonant rendering; avoid letter-spacing; use logical properties; icons not mirrored (no RTL languages in scope).

## 10. Copy guidelines

Plain verbs, sentence case, active voice. Name actions consistently ("Submit prescription" → toast "Prescription submitted"). Errors explain the fix, no apologies, no blame. Medical words use the glossary in `docs/06`. Never use jargon like "sync conflict" in worker UI — say "Waiting to send".

## 11. Screens checklist for the agent

Every screen must define: purpose, primary action, offline behaviour, loading/empty/error states, 3-language check, keyboard/focus order, and an e2e test id. Build the design tokens and component library (M1) before feature screens.
