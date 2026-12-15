// Synchronisation de la langue entre l'appareil et le compte
// (discipline_users.language), docs/SPEC-i18n.md §3.
import { currentLanguage, languageState, markLanguageSynced, normalizeLanguage, setLanguage, type Language } from '../i18n';
import { updateMe } from './api';

/** Enregistre la langue courante sur le compte (best-effort, réessayé au prochain lancement). */
export async function pushLanguage(): Promise<boolean> {
  try {
    await updateMe({ language: currentLanguage() });
    await markLanguageSynced();
    return true;
  } catch {
    return false;
  }
}

/**
 * Juste après la connexion (jeton déjà enregistré) :
 * 1. choix manuel pas encore enregistré (écran de choix, bascule) → il gagne ;
 * 2. sinon, langue du compte → reprise ;
 * 3. sinon (compte antérieur à la 1.6.0, sans langue) → français, rien n'est écrit.
 */
export async function syncLanguageAfterLogin(serverLanguage: string | null | undefined) {
  const s = languageState();
  const server = normalizeLanguage(serverLanguage);
  if (s.source === 'manual' && !s.synced) {
    if (server === s.value) await markLanguageSynced();
    else await pushLanguage();
    return;
  }
  await setLanguage(server ?? 'fr', 'server');
}

/**
 * Au lancement, utilisateur connecté (réponse de GET /users/me) : renvoie un
 * choix manuel en attente, sinon adopte la langue du compte (changée sur un
 * autre appareil).
 */
export async function adoptServerLanguage(serverLanguage: string | null | undefined) {
  const s = languageState();
  if (s.source === 'manual' && !s.synced) {
    await pushLanguage();
    return;
  }
  const server = normalizeLanguage(serverLanguage);
  if (server && server !== s.value) await setLanguage(server, 'server');
}

/** Choix dans les Réglages : appliqué tout de suite, puis enregistré sur le compte. */
export async function chooseLanguage(value: Language, loggedIn: boolean) {
  await setLanguage(value, 'manual');
  if (loggedIn) await pushLanguage();
}
