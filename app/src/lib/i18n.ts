// English / Spanish. Strings are written in English in the code and looked up in ES; a missing entry falls back
// to English. Changing the language remounts the app (see _layout), so plain t() calls are enough.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { ES } from './i18n-es';

export type Lang = 'en' | 'es';
const KEY = 'kd.lang';

function deviceLang(): Lang {
  try {
    const loc = Intl.DateTimeFormat().resolvedOptions().locale || '';
    return loc.toLowerCase().startsWith('es') ? 'es' : 'en';
  } catch { return 'en'; }
}

let lang: Lang = deviceLang();
const subs = new Set<() => void>();
AsyncStorage.getItem(KEY).then((v) => { if ((v === 'en' || v === 'es') && v !== lang) { lang = v; subs.forEach((f) => f()); } }).catch(() => {});

export const getLang = () => lang;
export const locale = () => (lang === 'es' ? 'es-EC' : 'en-US');
export function setLang(l: Lang) {
  lang = l;
  AsyncStorage.setItem(KEY, l).catch(() => {});
  subs.forEach((f) => f());
}
export function useLang() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => lang, () => lang);
}

/** t('Hello {name}', { name }) */
export function t(text: string, vars?: Record<string, string | number | null | undefined>) {
  let s = lang === 'es' ? ES[text] ?? text : text;
  if (vars) for (const k in vars) s = s.split(`{${k}}`).join(String(vars[k] ?? ''));
  return s;
}

/** Number formatted for the current language: 1,511 / 1.511 */
export const num = (n: number) => n.toLocaleString(locale());
