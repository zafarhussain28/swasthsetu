---
trigger: model_decision
description: Apply when writing or changing any user-facing text, message template, form label, notification, transcript display, or audio-language logic.
---

# Language rules (Hindi, Telugu, English)

1. Supported UI languages: `en`, `hi`, `te`. Supported audio languages: `hi`, `te`, `unknown`. Marathi is **not** in scope.
2. **No hard-coded user-facing strings.** Use i18next keys. Key format: `module.screen.element` (e.g. `worker.vitals.spo2.label`). All three languages must exist for every key; CI fails on a missing key.
3. New or machine-drafted translations are marked `"_review": "pending"` in the JSON until a native speaker confirms. Never mark a string reviewed yourself.
4. **Three-language messages** to patients are built from pre-written templates (`apps/api/app/messages/templates/`), not machine translation. Order: English, Hindi, Telugu. Variables (names, dates, distances, facility names) are inserted; facility and person names are never translated.
5. **Prescription body is verbatim** and appears in its own labelled block. Only the label around it is translated. Never run translation, summarization, spell-correction or normalization on it.
6. Language switching is instant (no reload), persisted per user, and always reachable from the header.
7. Bundle Noto Sans, Noto Sans Devanagari and Noto Sans Telugu locally (service-worker cached). Never load fonts from a CDN at runtime in the worker app.
8. Numbers for vitals use Latin digits in all languages (decision recorded in `MEMORY.md`). Dates use `DD MMM YYYY` with localized month names.
9. Layouts must survive 40% longer strings (Telugu/Hindi). Test with the longest strings. No fixed-width buttons or truncated safety text.
10. Every transcript is stored with its `language` and `asr_confidence` and displayed with the label "Machine transcript — may contain errors" in the viewer's language.
11. Emergency screen text is short, imperative, and available in all three languages offline.
