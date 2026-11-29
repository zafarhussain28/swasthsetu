import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enAdmin from './resources/en/admin.json';
import enCommon from './resources/en/common.json';
import enDoctor from './resources/en/doctor.json';
import enErrors from './resources/en/errors.json';
import enMessages from './resources/en/messages.json';
import enPatient from './resources/en/patient.json';
import enTriage from './resources/en/triage.json';
import enWorker from './resources/en/worker.json';

import hiAdmin from './resources/hi/admin.json';
import hiCommon from './resources/hi/common.json';
import hiDoctor from './resources/hi/doctor.json';
import hiErrors from './resources/hi/errors.json';
import hiMessages from './resources/hi/messages.json';
import hiPatient from './resources/hi/patient.json';
import hiTriage from './resources/hi/triage.json';
import hiWorker from './resources/hi/worker.json';

import teAdmin from './resources/te/admin.json';
import teCommon from './resources/te/common.json';
import teDoctor from './resources/te/doctor.json';
import teErrors from './resources/te/errors.json';
import teMessages from './resources/te/messages.json';
import tePatient from './resources/te/patient.json';
import teTriage from './resources/te/triage.json';
import teWorker from './resources/te/worker.json';

export type SupportedLang = 'en' | 'hi' | 'te';

const STORAGE_KEY = 'swasthsetu_lang';

const resources = {
  en: {
    common: enCommon,
    worker: enWorker,
    doctor: enDoctor,
    patient: enPatient,
    admin: enAdmin,
    triage: enTriage,
    errors: enErrors,
    messages: enMessages,
  },
  hi: {
    common: hiCommon,
    worker: hiWorker,
    doctor: hiDoctor,
    patient: hiPatient,
    admin: hiAdmin,
    triage: hiTriage,
    errors: hiErrors,
    messages: hiMessages,
  },
  te: {
    common: teCommon,
    worker: teWorker,
    doctor: teDoctor,
    patient: tePatient,
    admin: teAdmin,
    triage: teTriage,
    errors: teErrors,
    messages: teMessages,
  },
} as const;

function readInitialLang(): SupportedLang {
  if (typeof window === 'undefined') return 'en';
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === 'hi' || stored === 'te' || stored === 'en') {
    return stored;
  }
  return 'en';
}

export function applyDocumentLang(lang: SupportedLang): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

export async function switchLanguage(lang: SupportedLang): Promise<void> {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, lang);
  }
  applyDocumentLang(lang);
  await i18n.changeLanguage(lang);
}

const initialLang = readInitialLang();
applyDocumentLang(initialLang);

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLang,
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: { escapeValue: false },
});

/** Format date as DD MMM YYYY with localized month name and Latin digits (D-07). */
export function formatClinicalDate(isoDate: string | Date, lang: SupportedLang): string {
  const date = typeof isoDate === 'string' ? new Date(isoDate) : isoDate;
  const localeMap: Record<SupportedLang, string> = {
    en: 'en-IN-u-nu-latn',
    hi: 'hi-IN-u-nu-latn',
    te: 'te-IN-u-nu-latn',
  };
  return new Intl.DateTimeFormat(localeMap[lang], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

export default i18n;
