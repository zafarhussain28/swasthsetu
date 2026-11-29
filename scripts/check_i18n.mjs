/**
 * i18n key & placeholder parity check (en / hi / te).
 * Enforced in M1 (T-020) once translation resources are scaffolded.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const i18nRoot = resolve(import.meta.dirname, '../apps/web/src/core/i18n/resources');

if (!existsSync(i18nRoot)) {
  console.log('[check:i18n] i18n resources directory not created yet (scheduled for M1 T-020).');
  process.exit(0);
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
let failed = false;

for (const ns of namespaces) {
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
}

if (failed) process.exit(1);
console.log(`[check:i18n] Verified ${namespaces.length} namespace(s) across en/hi/te.`);
