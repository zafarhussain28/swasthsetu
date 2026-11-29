# SwasthSetu ML Service (`apps/ml`)

Optional local fallback ASR (`LocalIndicProvider` using AI4Bharat IndicWhisper hi/te) and optional MIMIC-IV-ED triage ML (`ML_TRIAGE_ENABLED=true`, only if credentialed MIMIC access is granted).

Primary Hindi/Telugu ASR uses Cloudflare Workers AI free tier via `apps/api/app/asr/` (`docs/13_ASR_CLOUDFLARE.md`).
