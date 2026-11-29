# 13 — Speech-to-Text with Cloudflare Workers AI (free tier)

**Decision D-27 (user):** Hindi/Telugu speech recognition uses **Cloudflare Workers AI free tier** as the primary provider. Provider is behind an adapter so it can be swapped (local IndicWhisper, mock) without touching triage code.

> **Scope assumption:** "Cloudflare models" = speech-to-text for Hindi/Telugu audio. Templates stay human-written (no runtime machine translation), symptom extraction stays deterministic (lexicons), and no LLM is used for clinical decisions. An optional English gloss for doctors is described in §8.

## 1. What the free tier gives (verify in your Cloudflare dashboard before relying on it)

- Workers AI free allocation: **10,000 Neurons per day**, resetting at **00:00 UTC**. Beyond it, calls fail until reset (or you move to a paid plan — **not allowed in this project**).
- Model: `@cf/openai/whisper-large-v3-turbo` (OpenAI Whisper, **not** an Indic-tuned model). Listed price ≈ **46.63 Neurons per audio minute** → roughly **190 audio minutes/day** at a 9,000-neuron safety budget. Older Cloudflare material described a much smaller Whisper allowance, so **measure real usage in the spike (T-063a)** before trusting the arithmetic.
- Input parameters seen in the model schema: `audio` (base64), `task` (`transcribe`|`translate`), `language` (ISO-639-1), `vad_filter`, `initial_prompt`, `prefix`, `beam_size`. Output includes `text`, `word_count`, `vtt`, and `transcription_info` (`language`, `language_probability`, `duration`, `compression_ratio`…).
- ASR rate limit: 720 requests/minute (not a constraint for this project).
- The free allocation is **shared across all Workers AI usage** in the account. Do not use Workers AI LLMs for anything else.

## 2. Honest quality position

- Whisper large-v3-turbo is multilingual and includes Hindi and Telugu, but its accuracy on **rural, noisy, dialectal Telugu/Hindi is unproven**; Telugu is expected to be weaker than Hindi.
- Earlier we noted a benchmark where *base* Whisper failed badly on Indic languages zero-shot; large-v3-turbo was **not** verified there. Therefore: **measure, don't assume** (T-111 compares providers on the team's recordings).
- Whisper can **hallucinate text on silence/noise**. Guard against it (§5) and remember: a hallucinated danger phrase can only cause an over-triage upgrade, never a downgrade, and the doctor can override with a reason.
- **Speech is never the sole emergency trigger** (unchanged): icons + checklist + vitals decide on-device.

## 3. Architecture

```
Worker PWA ──(sync)──► FastAPI ──► jobs table (kind='asr')
                                      │ worker process (apps/api/app/asr/)
                                      ▼
                         AsrProvider interface
                         ├─ CloudflareProvider  (REST: /accounts/{id}/ai/run/@cf/openai/whisper-large-v3-turbo)
                         ├─ LocalIndicProvider  (optional: apps/ml IndicWhisper hi/te)
                         └─ MockProvider        (scripted transcripts for tests/demo)
```

The FastAPI backend calls Cloudflare's **REST API** with an API token; no Cloudflare Worker is required. Create the token with **only the Workers AI permission**. Env: `ASR_MODE=cloudflare|local|mock`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `ASR_MODEL=@cf/openai/whisper-large-v3-turbo`. Secrets only via env; never in the repo, the browser, or logs.

`AsrProvider.transcribe(audio_bytes, language_hint) -> AsrResult{text, language, language_probability, duration_s, compression_ratio, segments?, provider, model, raw_ref}`.

## 4. Audio preparation (server-side, before the call)

1. Input from the PWA is browser audio (often webm/opus). **Transcode with ffmpeg** to mono, 16 kHz (MP3 or WAV; Cloudflare's own tutorial uses MP3). Do not send webm unless the spike proves it works.
2. **Chunk by time, not by raw bytes** (byte-slicing a compressed file breaks decoding): segments ≤ 30 s, with ~0.5 s overlap; prefer silence boundaries.
3. Skip the call and mark `asr_status=skipped_silent` if the clip is shorter than 1 s or its RMS is below the silence threshold.
4. Base64-encode each chunk; keep requests small; process sequentially per clip, concatenate text in order.

## 5. Calling the model

- **Always pass `language` explicitly**: `hi` for Hindi, `te` for Telugu (the schema shows a default of `en`, and docs elsewhere say "auto-detect if omitted" — do not rely on either).
- `audio_lang = unknown`: run the clip **twice** (`hi` and `te`), keep **both** transcripts, run phrase matching on both, and show both to the doctor, each labelled with its language and checks. (Costs 2× budget; the guard in §6 applies.)
- Set `vad_filter: true` to reduce silence hallucination.
- `initial_prompt` (optional, test in the spike): a short neutral context sentence in the target language (e.g., "patient describing symptoms to a health worker") may improve consistency. Never put patient data in prompts.
- `task: transcribe` always for the clinical transcript.
- **Plausibility checks** on each result: script check (Hindi → mostly Devanagari; Telugu → mostly Telugu script); very high `compression_ratio`, extremely repetitive text, or text far longer than the audio duration allows → `asr_status=low_confidence` (kept, flagged, never used to downgrade).

## 6. Free-tier budget guard (mandatory)

- Table `asr_usage_daily(date_utc, est_neurons, audio_seconds, calls, failures)`.
- Before each call: `est = ceil(duration_min × policy.asr.neurons_per_audio_min)`; if `today.est_neurons + est > policy.asr.daily_neuron_budget` → **do not call**; set job `deferred` with `run_after = next 00:00 UTC`; UI shows "Transcript pending (daily free limit reached)".
- On a provider "limit/quota" error: stop calling for the day, defer remaining jobs, alert the exceptions queue once.
- On transient errors (network, 5xx): retry with exponential backoff + jitter up to `asr.max_attempts`, then `asr_status=failed` (doctor still sees audio).
- Priority: ASR jobs for **RED/YELLOW cases first**, GREEN later.
- Demo safety: a `ASR_MODE=mock` switch and a pre-warmed set of transcripts so the demo never depends on remaining quota.
- Track the real usage reported by the Cloudflare dashboard during the spike and adjust `neurons_per_audio_min` if the estimate is off.

## 7. Privacy and compliance (important)

- Using Cloudflare means **patient audio leaves our servers to a third-party AI provider**. For the prototype this is acceptable **only with synthetic or explicitly consented demo audio**. State it in the consent text (3 languages), in the README and in the report.
- I have **not** verified Cloudflare's current data-usage/retention terms; the agent and the user must read Cloudflare's Workers AI "data usage" page before any consented recording is sent, and record the conclusion in `MEMORY.md`.
- Send **only the audio** (no names, ids, phones). Provider calls are logged with job id and byte/second counts only — **never the audio or transcript**.
- Consent flow: "Recording consent" and "Allow cloud transcription" are **separate toggles**. If cloud transcription is declined, audio is stored for the doctor but no ASR job is created.
- Real deployment would need a legal review (DPDP, cross-border processing, retention). Add this to limitations.

## 8. Optional: English gloss for doctors (SHOULD, behind a flag)

If a doctor doesn't read Hindi/Telugu, an English gloss can help. Use the **same model with `task: translate`** (extra cost, budget-guarded). Show it as **"Machine translation — may be wrong. Listen to the audio."** Never use the gloss for triage, never put it in patient messages, never edit the prescription with it. Flag: `ASR_GLOSS_ENABLED=false` by default.

(Cloudflare also offers translation models such as M2M100, but **Telugu support there is unconfirmed**; do not use them for anything clinical or patient-facing.)

## 9. Data stored

`audio_clips.transcript_text`, `transcript_lang`, `asr_confidence` (derived: language_probability and checks), `asr_status` (`pending|done|low_confidence|failed|skipped_silent|deferred`), `asr_provider`, `asr_model`, `asr_checks(jsonb)`. For `unknown` language: two rows in a `transcripts` child table (one per language run) — add this table (`audio_clip_id, language, text, probability, checks, provider, model`).

## 10. Tests (all offline via MockProvider + recorded fixtures)

- Provider contract tests (shape of `AsrResult`); error mapping (quota, 5xx, malformed response).
- Budget guard: at 8,990/9,000 neurons a 1-min clip is deferred; at next UTC day it runs; deferred jobs preserve priority.
- Language handling: `hi`/`te` passed explicitly; `unknown` produces two transcripts.
- Chunking: ≥ 95 s clip yields ordered segments ≤ 30 s with overlap; reassembly order correct.
- Silence: silent clip is skipped, no provider call.
- Hallucination guard: repetitive transcript flagged `low_confidence`.
- Privacy: logs contain no transcript/audio; request payload contains no identifiers.
- Phrase matching on both Devanagari and Telugu transcripts including slightly wrong forms.
- Integration test using the **real** provider is **opt-in** (`pytest -m cloudflare_live`), uses synthetic audio, and is never required in CI.

## 11. Spike (T-063a) — do this before building the rest of ASR

1. 🧑 Create a Cloudflare account, enable Workers AI, create a **Workers-AI-only API token**.
2. Send 10 short Hindi and 10 short Telugu synthetic clips (webm/opus original, MP3 and WAV transcoded) with explicit `language`.
3. Record: which formats are accepted, latency, output quality, `transcription_info` fields, neurons consumed per minute in the dashboard, error shape when the limit is hit (use a deliberately large batch on a spare day, or read docs).
4. Write findings to `MEMORY.md` and adjust `asr.neurons_per_audio_min` and the audio pipeline.
5. If Telugu quality is unusable, record it; fall back to `LocalIndicProvider` for Telugu (optional, may need a GPU/Colab) or present Telugu transcripts as "low accuracy" and rely on icons/checklist — **do not hide the limitation**.
