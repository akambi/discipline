import { Platform } from 'react-native';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

// Transcription sur l'appareil quand c'est possible : l'audio ne quitte pas le
// téléphone. Sinon, on garde la reconnaissance réseau du système (Apple / Google)
// pour que la dictée fonctionne partout.

export const SPEECH_LANG = 'fr-CA';

/** Langue de dictée selon la langue de l'app (1.6.0) : fr-CA ou en-US. */
export function speechLang(appLanguage: 'fr' | 'en'): string {
  return appLanguage === 'en' ? 'en-US' : SPEECH_LANG;
}

// Résultat par langue de dictée (la langue de l'app peut changer en cours de route).
const androidOnDevice = new Map<string, boolean>();

const norm = (l: string) => l.replace('_', '-').toLowerCase();

/**
 * iOS : supportsOnDeviceRecognition() ; le module natif revérifie ensuite sur le
 * moteur de la langue demandée (fr-CA) et reste en mode réseau s'il ne la
 * supporte pas hors ligne.
 * Android : moteur hors ligne disponible ET langue installée sur l'appareil
 * (sinon le moteur local échouerait). Résultat mis en cache.
 */
export async function canTranscribeOnDevice(lang = SPEECH_LANG): Promise<boolean> {
  if (Platform.OS === 'ios') {
    try { return ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(); } catch { return false; }
  }
  if (Platform.OS !== 'android') return false;
  const cached = androidOnDevice.get(lang);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    if (ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
      const { installedLocales } = await ExpoSpeechRecognitionModule.getSupportedLocales({});
      ok = installedLocales.some(l => norm(l) === norm(lang));
    }
  } catch {
    ok = false;
  }
  androidOnDevice.set(lang, ok);
  return ok;
}

/** Le moteur local a échoué : on n'y revient pas pendant ce lancement (pour cette langue). */
export function markOnDeviceUnavailable(lang = SPEECH_LANG) {
  if (Platform.OS === 'android') androidOnDevice.set(lang, false);
}
