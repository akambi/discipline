// 1.5.1 — autorisations de la dictée et messages d'erreur, sans dépendance
// React Native : la logique est testée seule (tests/speech-input.test.js) et
// branchée sur la librairie par lib/useSpeechInput.ts.

export interface MicPermission {
  granted:     boolean;
  /** false = refus définitif : seule l'app Réglages peut rendre l'accès. */
  canAskAgain: boolean;
}

export type MicEvent =
  | 'mic_permission_prompt_shown' | 'mic_permission_granted' | 'mic_permission_denied'
  | 'mic_settings_opened' | 'speech_error';

export interface SpeechPermissionDeps {
  /** Micro (et reconnaissance vocale sur iOS). */
  getPermissions():     Promise<MicPermission>;
  requestPermissions(): Promise<MicPermission>;
  /** Écran d'explication ; true = « Continuer », false = « Plus tard ». */
  explain():            Promise<boolean>;
  /** Micro désactivé ; choix de l'utilisateur. */
  showBlocked():        Promise<'settings' | 'write' | 'dismiss'>;
  openSettings():       void | Promise<void>;
  writeInstead():       void;
  /** Lance réellement la reconnaissance. */
  begin():              void | Promise<void>;
  track(event: MicEvent, props?: { source?: string; code?: string; screen?: string }): void;
}

export type StartOutcome = 'started' | 'later' | 'denied' | 'settings' | 'write' | 'dismissed';

export const EXPLAIN_TITLE   = 'Dicter avec le micro';
export const EXPLAIN_MESSAGE = 'RedSignal a besoin du micro pour que tu puisses dicter tes tâches. Ta voix est transcrite pour créer tes tâches.';
export const BLOCKED_TITLE   = 'Micro désactivé';
export const BLOCKED_MESSAGE = 'Le micro est désactivé pour RedSignal. Active-le dans les réglages pour dicter, ou écris ta tâche ci-dessous.';

/** Langue des textes (1.6.0) ; module pur, sans i18next : français par défaut. */
export type SpeechLanguage = 'fr' | 'en';

export interface SpeechTexts {
  explainTitle: string; explainMessage: string;
  blockedTitle: string; blockedMessage: string;
  later: string; continue: string; writeInstead: string; openSettings: string;
  dictation: string;
}

const TEXTS: Record<SpeechLanguage, SpeechTexts> = {
  fr: {
    explainTitle: EXPLAIN_TITLE, explainMessage: EXPLAIN_MESSAGE,
    blockedTitle: BLOCKED_TITLE, blockedMessage: BLOCKED_MESSAGE,
    later: 'Plus tard', continue: 'Continuer', writeInstead: 'Écrire plutôt', openSettings: 'Ouvrir les réglages',
    dictation: 'Dictée',
  },
  en: {
    explainTitle: 'Dictate with the mic',
    explainMessage: 'RedSignal needs the mic so you can dictate your tasks. Your voice is transcribed to create your tasks.',
    blockedTitle: 'Mic turned off',
    blockedMessage: 'The mic is turned off for RedSignal. Turn it on in Settings to dictate, or type your task below.',
    later: 'Later', continue: 'Continue', writeInstead: 'Type instead', openSettings: 'Open Settings',
    dictation: 'Dictation',
  },
};

export function speechTexts(lang: SpeechLanguage = 'fr'): SpeechTexts {
  return TEXTS[lang] ?? TEXTS.fr;
}

/**
 * Point d'entrée unique de la dictée :
 * - accordée : démarre ;
 * - redemandable : explication, puis demande système ; acceptée → démarre
 *   tout de suite, sans second appui ;
 * - refus définitif : message avec « Ouvrir les réglages » / « Écrire plutôt ».
 */
export async function startWithPermission(deps: SpeechPermissionDeps, screen?: string): Promise<StartOutcome> {
  const current = await deps.getPermissions();
  if (current.granted) {
    await deps.begin();
    return 'started';
  }

  if (current.canAskAgain) {
    deps.track('mic_permission_prompt_shown', { screen });
    if (!(await deps.explain())) return 'later';
    const res = await deps.requestPermissions();
    if (res.granted) {
      deps.track('mic_permission_granted', { source: 'prompt', screen });
      await deps.begin();
      return 'started';
    }
    deps.track('mic_permission_denied', { source: res.canAskAgain ? 'prompt' : 'prompt_definitif', screen });
    return 'denied';
  }

  return showBlockedFlow(deps, screen);
}

export async function showBlockedFlow(deps: SpeechPermissionDeps, screen?: string): Promise<StartOutcome> {
  const choice = await deps.showBlocked();
  if (choice === 'settings') {
    deps.track('mic_settings_opened', { screen });
    await deps.openSettings();
    return 'settings';
  }
  if (choice === 'write') {
    deps.writeInstead();
    return 'write';
  }
  return 'dismissed';
}

/**
 * Retour dans l'app (AppState « active ») : relit l'état. Si l'utilisateur
 * revient des Réglages avec le micro activé, la dictée marche au prochain
 * appui, sans redémarrage.
 */
export async function refreshAfterResume(deps: Pick<SpeechPermissionDeps, 'getPermissions' | 'track'>, fromSettings: boolean, screen?: string) {
  const p = await deps.getPermissions();
  if (fromSettings && p.granted) deps.track('mic_permission_granted', { source: 'settings', screen });
  return p;
}

// ─── Erreurs de la librairie ───────────────────────────────────────────────────

/** Codes attendus en usage normal : jamais journalisés comme incidents. */
const EXPECTED = new Set(['aborted', 'no-speech', 'speech-timeout', 'not-allowed']);

/** Erreurs qui ne doivent rien afficher (arrêt volontaire). */
const SILENT = new Set(['aborted']);

const MESSAGES_EN: Record<string, string> = {
  'no-speech':              "I didn't hear anything. Tap the mic and speak, or type your task below.",
  'speech-timeout':         "I didn't hear anything. Tap the mic and speak, or type your task below.",
  'network':                'Dictation needs an internet connection on this phone. Check your connection, or type your task below.',
  'audio-capture':          'The mic is unavailable (maybe another app is using it). Try again in a moment, or type your task below.',
  'busy':                   'Dictation is already running. Try again in a moment.',
  'language-not-supported': "English dictation isn't available on this phone. You can type your task below.",
  'service-not-allowed':    "Dictation isn't available on this phone. You can type your task below.",
};
const DEFAULT_MESSAGE_EN = "Dictation didn't work. Try again, or type your task below.";

const MESSAGES: Record<string, string> = {
  'no-speech':              "Je n'ai rien entendu. Touche le micro et parle, ou écris ta tâche ci-dessous.",
  'speech-timeout':         "Je n'ai rien entendu. Touche le micro et parle, ou écris ta tâche ci-dessous.",
  'network':                'La dictée a besoin d’une connexion internet sur ce téléphone. Vérifie ta connexion, ou écris ta tâche ci-dessous.',
  'audio-capture':          'Le micro est indisponible (peut-être utilisé par une autre app). Réessaie dans un instant, ou écris ta tâche ci-dessous.',
  'busy':                   'La dictée est déjà en cours. Réessaie dans un instant.',
  'language-not-supported': 'La dictée en français n’est pas disponible sur ce téléphone. Tu peux écrire ta tâche ci-dessous.',
  'service-not-allowed':    'La dictée n’est pas disponible sur ce téléphone. Tu peux écrire ta tâche ci-dessous.',
};
const DEFAULT_MESSAGE = 'La dictée n’a pas fonctionné. Réessaie, ou écris ta tâche ci-dessous.';

/** Message à afficher (français par défaut), ou null si rien ne doit s'afficher. Jamais le message brut. */
export function speechErrorMessage(code: string | undefined | null, lang: SpeechLanguage = 'fr'): string | null {
  const c = code || 'unknown';
  if (SILENT.has(c)) return null;
  if (lang === 'en') return MESSAGES_EN[c] ?? DEFAULT_MESSAGE_EN;
  return MESSAGES[c] ?? DEFAULT_MESSAGE;
}

/** L'erreur doit-elle être journalisée (événement speech_error) ? */
export function isUnexpectedSpeechError(code: string | undefined | null): boolean {
  return !EXPECTED.has(code || 'unknown');
}

/** Refus d'autorisation remonté par la librairie au démarrage. */
export function isPermissionError(code: string | undefined | null): boolean {
  return code === 'not-allowed';
}
