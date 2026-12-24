import en from './en.json';
import km from './km.json';
import type { Language } from '../types/video';

export type Translations = typeof km;

const DICTIONARIES: Record<Language, Translations> = { km, en };

export function getDictionary(lang: Language): Translations {
  return DICTIONARIES[lang] ?? km;
}

export function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}
