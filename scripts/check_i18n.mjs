/**
 * i18n key, placeholder, review-sidecar, and clinical reason-key parity check (en / hi / te).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const i18nRoot = resolve(root, 'apps/web/src/core/i18n/resources');
const reasonKeysPath = resolve(root, 'packages/shared/reason_keys.generated.json');
const rulesPath = resolve(root, 'packages/shared/triage_rules.v1.json');

if (!existsSync(i18nRoot)) {
  console.error('[check:i18n] Missing i18n resources directory');
  process.exit(1);
}

const langs = ['en', 'hi', 'te'];
const extractKeys = (obj, prefix = '') => {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...extractKeys(v, path));
    } else {
      keys.push([path, String(v)]);
    }
  }
  return keys;
};

const extractPlaceholders = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

const namespaces = readdirSync(resolve(i18nRoot, 'en')).filter((f) => f.endsWith('.json'));
const reviewPath = resolve(i18nRoot, 'review.json');
let failed = false;

if (!existsSync(reviewPath)) {
  console.error('[check:i18n] Missing sidecar review.json');
  failed = true;
}
const reviewData = existsSync(reviewPath) ? JSON.parse(readFileSync(reviewPath, 'utf8')) : {};
const loadedLangMapsByNs = {};

for (const ns of namespaces) {
  const nsName = ns.replace(/\.json$/, '');
  if (!reviewData[nsName] || !('_review' in reviewData[nsName])) {
    console.error(`[check:i18n] Missing _review entry for namespace "${nsName}" in review.json`);
    failed = true;
  }

  const maps = {};
  for (const lang of langs) {
    const filePath = resolve(i18nRoot, lang, ns);
    if (!existsSync(filePath)) {
      console.error(`[check:i18n] Missing ${lang}/${ns}`);
      failed = true;
      continue;
    }
    maps[lang] = new Map(extractKeys(JSON.parse(readFileSync(filePath, 'utf8'))));
  }
  loadedLangMapsByNs[nsName] = maps;

  if (!maps.en) continue;
  for (const [key, enVal] of maps.en.entries()) {
    const enPh = extractPlaceholders(enVal).join(',');
    for (const lang of ['hi', 'te']) {
      if (!maps[lang]?.has(key)) {
        console.error(`[check:i18n] Missing key "${key}" in ${lang}/${ns}`);
        failed = true;
      } else {
        const ph = extractPlaceholders(maps[lang].get(key)).join(',');
        if (ph !== enPh) {
          console.error(`[check:i18n] Placeholder mismatch for "${key}" in ${lang}/${ns}`);
          failed = true;
        }
      }
    }
  }
  for (const lang of ['hi', 'te']) {
    if (!maps[lang]) continue;
    for (const extraKey of maps[lang].keys()) {
      if (!maps.en.has(extraKey)) {
        console.error(`[check:i18n] Extra key "${extraKey}" in ${lang}/${ns} missing from en`);
        failed = true;
      }
    }
  }
}

// T-036: Join packages/shared/reason_keys.generated.json and danger-sign label_keys against triage.json (en/hi/te)
const triageMaps = loadedLangMapsByNs.triage;
if (existsSync(reasonKeysPath) && triageMaps?.en) {
  const manifest = JSON.parse(readFileSync(reasonKeysPath, 'utf8'));
  for (const fullKey of manifest.keys) {
    const localKey = fullKey.replace(/^triage\./, '');
    for (const lang of langs) {
      if (!triageMaps[lang]?.has(localKey)) {
        console.error(`[check:i18n] Missing generated triage reason key "${fullKey}" (expected "${localKey}") in ${lang}/triage.json`);
        failed = true;
      }
    }
  }
}

if (existsSync(rulesPath) && triageMaps?.en) {
  const rules = JSON.parse(readFileSync(rulesPath, 'utf8'));
  for (const sign of rules.danger_signs ?? []) {
    for (const lang of langs) {
      if (!triageMaps[lang]?.has(sign.label_key)) {
        console.error(`[check:i18n] Missing danger sign label "${sign.label_key}" in ${lang}/triage.json`);
        failed = true;
      }
    }
  }
}

if (failed) process.exit(1);
console.log(`[check:i18n] Verified ${namespaces.length} namespace(s) + all triage reason/danger-sign keys across en/hi/te.`);
