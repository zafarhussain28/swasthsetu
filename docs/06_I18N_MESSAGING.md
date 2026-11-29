# 06 — Languages, Messaging, and Prescription Integrity

## 1. Three separate language settings

| Setting | Options | Controlled by | Used for |
|---|---|---|---|
| **UI language** | `en`, `hi`, `te` | each user, persisted | all interface text |
| **Audio language** | `hi`, `te`, `unknown` | worker, per case | ASR model selection |
| **Message language** | all three, always | system | every outgoing patient/worker message |

Patient `preferred_lang` is stored for display ordering and future use, but messages always include all three languages.

## 2. UI i18n implementation

- i18next with JSON resources: `apps/web/src/core/i18n/resources/{en,hi,te}/*.json`, namespaces per module (`common`, `worker`, `doctor`, `patient`, `admin`, `triage`, `errors`, `messages`).
- Key format `module.screen.element`; descriptive, no sentences as keys.
- A CI script verifies all keys exist in all three languages and that placeholders match (`{{name}}`).
- `_review` flag: strings drafted by the agent or machine must carry `"_review": "pending"` (in a sidecar `review.json` per namespace). Only a human changes it.
- Language switcher: header, always visible; applies instantly; saved to user profile (online) and localStorage (offline).
- Fonts bundled locally: Noto Sans, Noto Sans Devanagari, Noto Sans Telugu (WOFF2 subsets); `font-display: swap`; precached by the service worker.
- `lang` attribute set on `<html>`; correct line-height for Indic scripts (≥ 1.5 body).
- Pluralization via i18next plural rules (Hindi/Telugu have simple plural forms; still use the API).
- Numbers: Latin digits everywhere (decision D-07). Dates `DD MMM YYYY`, localized month names; 24-hour times in clinical views.

### Medical UI glossary (starting set — native review required)

| English | Hindi | Telugu |
|---|---|---|
| Emergency | आपातकाल | అత్యవసరం |
| Next step | अगला कदम | తదుపరి చర్య |
| Doctor | डॉक्टर | డాక్టర్ |
| Prescription | पर्चा / प्रिस्क्रिप्शन | ప్రిస్క్రిప్షన్ |
| Blood pressure | रक्तचाप | రక్తపోటు |
| Pulse | नाड़ी | నాడి |
| Oxygen level | ऑक्सीजन स्तर | ఆక్సిజన్ స్థాయి |
| Temperature | तापमान | ఉష్ణోగ్రత |
| Breathing rate | सांस की दर | శ్వాస రేటు |
| Consent | सहमति | సమ్మతి |
| Sync pending | सिंक बाकी | సింక్ పెండింగ్ |

## 3. Audio capture

- Worker chooses audio language before recording; default from patient preference; `unknown` allowed.
- MediaRecorder (prefer `audio/webm;codecs=opus`); fall back to what the browser supports; store mime type.
- Limits: per clip ≤ 120 s (config), ≤ 5 clips per intake (config); show timer, level meter, noisy-environment warning (simple RMS check), playback, re-record.
- Consent gate: if recording consent declined, hide the recorder; icons/checklist still work.
- Upload after case data; server stores private; ASR job queued; transcript saved with `transcript_lang`, `asr_confidence`.
- Transcript label everywhere: "Machine transcript — may contain errors".

## 4. Three-language patient messages

**Never machine-translate at runtime.** Build from human-verified templates.

### Template registry
`apps/api/app/messages/templates/<template_id>.json`:
```json
{
  "id": "next_step_test",
  "en": "Next step: get a blood test at {{facility}} ({{distance_km}} km) before {{date}}.",
  "hi": "आपका अगला कदम: {{date}} से पहले {{facility}} ({{distance_km}} किमी) में खून की जाँच कराएँ।",
  "te": "మీ తదుపరి చర్య: {{date}} లోపు {{facility}} ({{distance_km}} కి.మీ) లో రక్త పరీక్ష చేయించుకోండి.",
  "_review": "pending"
}
```
(Sample strings above are drafts; native-speaker review required before demo.)

### Initial template ids
`prescription_ready`, `next_step_test`, `next_step_medicine`, `next_step_followup`, `reminder_test`, `reminder_medicine`, `reminder_followup`, `missed_step_visit`, `emergency_alert_doctor` (to doctor, EN only is acceptable; also HI/TE labels), `consent_text`, `facility_unavailable_alternative`, `episode_closed`.

### Message layout
```
EN: …
HI: …
TE: …
──────────────────────────────
Doctor's prescription / डॉक्टर का पर्चा / డాక్టర్ ప్రిస్క్రిప్షన్
(original, unchanged)
<exact prescription body_text>
— footer: Dr. <name>, <qualification>, <specialty>, Reg. <number> (<council>), <facility>, <timestamp>
```

- Variables: names, dates, distances, facility names are inserted as-is (not translated).
- Dates rendered per language (month names) but using Latin digits.
- Prescription block appears **only** when `prescription_version_id` is set; it references a specific immutable version.
- Footer is system-composed from the doctor profile snapshot, outside the verbatim block.
- Delivery: worker inbox (primary), patient page, and `sms_sim_log` (simulated). Lock-screen/preview text is generic: "Your care update is ready" in 3 languages.
- SMS length note: Hindi/Telugu are Unicode (≈ 70 chars/segment). Simulated SMS log should display estimated segment count; keep templates short; if a real gateway is ever added, cost scales with segments.
- Shared-phone households: if `shared_phone=true`, don't push full prescription to that number; require in-app open by worker/patient.

## 5. Prescription integrity (must pass automated tests)

1. `body_text` saved byte-for-byte; display via a component that renders text with `white-space: pre-wrap` and **no processing**.
2. SHA-256 stored; test recomputes the hash from the *delivered* message payload and from the patient-page render source and asserts equality with the stored hash.
3. No translation, spell-check, autocorrect, markdown rendering, or truncation on `body_text` anywhere (including notifications and PDFs/exports).
4. Doctor may write in any language; the system never alters it. If the patient cannot read it, the worker reads it aloud (a "read aloud" TTS button is optional: it speaks the *same text* using the device's voice for that language if available; show a notice that voice availability varies).
5. Amendment creates a new version; recipients are notified; old versions show "superseded".

## 6. Language edge cases

- Mixed Hindi–Telugu or dialect speech: `unknown` audio language; audio always available to the doctor.
- Names written in multiple scripts: store as entered; search is script- and transliteration-tolerant (basic normalization).
- Patient reads only one script: messages already include all three; UI highlights the patient's preferred language block first on the patient page (order remains EN/HI/TE in stored text).
- Missing translation key at runtime: fall back to English and log a dev warning (never show raw keys in production).
