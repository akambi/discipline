// Langue de l'app (RedSignal 1.6.0, docs/SPEC-i18n.md §2-3).
// i18next + react-i18next, ressources embarquées (init synchrone : aucune clé
// affichée au premier rendu). Hermes n'a pas Intl.PluralRules : polyfill
// importé avant i18next.
import 'intl-pluralrules';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { resources } from './resources';

export type Language = 'fr' | 'en';
export const LANGUAGES: Language[] = ['fr', 'en'];

/**
 * Origine du choix :
 * - device   : langue de l'appareil, premier lancement (écran de choix affiché) ;
 * - migrated : installation antérieure à la 1.6.0 (reste en français) ;
 * - manual   : choisie par l'utilisateur (écran de choix, bascule, Réglages) ;
 * - server   : reprise du compte (discipline_users.language).
 */
export type LanguageSource = 'device' | 'migrated' | 'manual' | 'server';

export interface StoredLanguage {
  value:  Language;
  source: LanguageSource;
  /** false : choix manuel pas encore enregistré sur le compte. */
  synced: boolean;
}

const STORAGE_KEY = 'app_language';

i18n.use(initReactI18next).init({
  resources,
  lng:           'fr',
  fallbackLng:   'fr',
  supportedLngs: LANGUAGES,
  interpolation: { escapeValue: false }, // React échappe déjà le texte rendu
  returnNull:    false,
});

export default i18n;

export function normalizeLanguage(value: unknown): Language | null {
  if (typeof value !== 'string') return null;
  const l = value.trim().toLowerCase().slice(0, 2);
  return (LANGUAGES as string[]).includes(l) ? (l as Language) : null;
}

/** Appareil en français → fr ; toute autre langue → en. */
export function deviceLanguage(): Language {
  try {
    return getLocales()[0]?.languageCode?.toLowerCase() === 'fr' ? 'fr' : 'en';
  } catch {
    return 'fr';
  }
}

let state: StoredLanguage = { value: 'fr', source: 'migrated', synced: true };

export function currentLanguage(): Language {
  return state.value;
}

export function languageState(): StoredLanguage {
  return state;
}

/** Locale Intl de la langue courante (dates, heures, nombres). */
export function locale(lang: Language = state.value): string {
  return lang === 'en' ? 'en-CA' : 'fr-CA';
}

async function persist(next: StoredLanguage) {
  state = next;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
}

/**
 * Langue au démarrage (avant le premier rendu des écrans) :
 * - choix déjà enregistré → repris ;
 * - session existante sans choix (mise à jour depuis la 1.5.x) → français ;
 * - premier lancement → langue de l'appareil, écran de choix à afficher.
 */
export async function initLanguage(): Promise<StoredLanguage> {
  let next: StoredLanguage | null = null;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const value = normalizeLanguage(parsed?.value);
      if (value) next = { value, source: parsed.source ?? 'manual', synced: parsed.synced !== false };
    }
    if (!next) {
      const hasSession = !!(await AsyncStorage.getItem('auth_user'));
      next = hasSession
        ? { value: 'fr', source: 'migrated', synced: true }
        : { value: deviceLanguage(), source: 'device', synced: true };
      await persist(next);
    }
  } catch {
    next = { value: 'fr', source: 'migrated', synced: true };
  }
  state = next;
  await i18n.changeLanguage(next.value);
  return next;
}

/** Change la langue tout de suite (sans redémarrage) et la garde sur l'appareil. */
export async function setLanguage(value: Language, source: LanguageSource, synced = source !== 'manual') {
  await persist({ value, source, synced });
  if (i18n.language !== value) await i18n.changeLanguage(value);
}

export async function markLanguageSynced() {
  if (!state.synced) await persist({ ...state, synced: true });
}

/** L'écran de choix est montré tant que la langue vient seulement de l'appareil. */
export function needsLanguageChoice(): boolean {
  return state.source === 'device';
}
