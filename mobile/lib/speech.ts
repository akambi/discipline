import { Platform } from 'react-native';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

// Transcription sur l'appareil quand c'est possible : l'audio ne quitte pas le
// téléphone. Sinon, on garde la reconnaissance réseau du système (Apple / Google)
// pour que la dictée fonctionne partout.

export const SPEECH_LANG = 'fr-CA';

let androidOnDevice: boolean | null = null;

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
  if (androidOnDevice !== null) return androidOnDevice;
  try {
    if (!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
      androidOnDevice = false;
    } else {
      const { installedLocales } = await ExpoSpeechRecognitionModule.getSupportedLocales({});
      androidOnDevice = installedLocales.some(l => norm(l) === norm(lang));
    }
  } catch {
    androidOnDevice = false;
  }
  return androidOnDevice;
}

/** Le moteur local a échoué : on n'y revient pas pendant ce lancement. */
export function markOnDeviceUnavailable() {
  if (Platform.OS === 'android') androidOnDevice = false;
}
