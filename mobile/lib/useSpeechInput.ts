import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { canTranscribeOnDevice, markOnDeviceUnavailable, speechLang } from './speech';
import { currentLanguage } from '../i18n';
import { logEvent } from './api';
import {
  startWithPermission, showBlockedFlow, refreshAfterResume, speechErrorMessage,
  isUnexpectedSpeechError, isPermissionError,
  speechTexts,
  type SpeechPermissionDeps, type MicPermission,
} from './speechPermission';

interface Options {
  /** Texte définitif dicté. */
  onFinal: (text: string) => void;
  /** « Écrire plutôt » : donner le focus au champ texte de l'écran. */
  onWriteInstead?: () => void;
  /** Écran appelant, pour les événements analytiques. */
  screen?: string;
}

async function readPermissions(): Promise<MicPermission> {
  const p = await ExpoSpeechRecognitionModule.getPermissionsAsync();
  return { granted: p.granted, canAskAgain: p.canAskAgain };
}

async function askPermissions(): Promise<MicPermission> {
  const p = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
  return { granted: p.granted, canAskAgain: p.canAskAgain };
}

function explain(): Promise<boolean> {
  const T = speechTexts(currentLanguage());
  return new Promise(resolve => {
    Alert.alert(T.explainTitle, T.explainMessage, [
      { text: T.later, style: 'cancel', onPress: () => resolve(false) },
      { text: T.continue, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

function showBlocked(): Promise<'settings' | 'write' | 'dismiss'> {
  const T = speechTexts(currentLanguage());
  return new Promise(resolve => {
    Alert.alert(T.blockedTitle, T.blockedMessage, [
      { text: T.writeInstead, style: 'cancel', onPress: () => resolve('write') },
      { text: T.openSettings, onPress: () => resolve('settings') },
    ], { cancelable: true, onDismiss: () => resolve('dismiss') });
  });
}

/**
 * 1.5.1 — seul point d'entrée de la dictée dans l'app (Capturer, rituel,
 * clarification, revue, réalisations). Vérifie les autorisations avant de
 * démarrer, ne montre jamais de message technique brut, et relit l'état au
 * retour des Réglages. Transcription sur l'appareil quand c'est possible,
 * bascule en mode réseau si le moteur local échoue.
 */
export function useSpeechInput({ onFinal, onWriteInstead, screen }: Options) {
  const [listening,  setListening]  = useState(false);
  const [transcript, setTranscript] = useState('');
  const onDeviceRun  = useRef(false);
  const busy         = useRef(false);
  const fromSettings = useRef(false);
  const onFinalRef   = useRef(onFinal);
  const onWriteRef   = useRef(onWriteInstead);
  onFinalRef.current = onFinal;
  onWriteRef.current = onWriteInstead;

  function track(event: Parameters<SpeechPermissionDeps['track']>[0], props: { source?: string; code?: string; screen?: string } = {}) {
    logEvent(event, props);
  }

  function startRecognition(onDevice: boolean) {
    onDeviceRun.current = onDevice;
    try {
      ExpoSpeechRecognitionModule.start({
        lang:           speechLang(currentLanguage()),
        interimResults: true,
        continuous:     false,
        ...(onDevice ? { requiresOnDeviceRecognition: true } : {}),
      });
    } catch (e: any) {
      reportError(e?.code ?? 'unknown');
    }
  }

  const deps: SpeechPermissionDeps = {
    getPermissions:     readPermissions,
    requestPermissions: askPermissions,
    explain,
    showBlocked,
    openSettings: () => { fromSettings.current = true; return Linking.openSettings(); },
    writeInstead: () => onWriteRef.current?.(),
    begin: async () => {
      setTranscript('');
      startRecognition(await canTranscribeOnDevice(speechLang(currentLanguage())));
    },
    track,
  };

  function reportError(code: string) {
    setListening(false);
    if (isUnexpectedSpeechError(code)) track('speech_error', { code, screen });
    const lang = currentLanguage();
    const msg = speechErrorMessage(code, lang);
    if (msg) Alert.alert(speechTexts(lang).dictation, msg);
  }

  useSpeechRecognitionEvent('start',  () => setListening(true));
  useSpeechRecognitionEvent('end',    () => setListening(false));
  useSpeechRecognitionEvent('result', e => {
    const text = e.results[0]?.transcript ?? '';
    setTranscript(text);
    if (e.isFinal && text) onFinalRef.current(text);
  });
  useSpeechRecognitionEvent('error', e => {
    if (onDeviceRun.current && ['language-not-supported', 'service-not-allowed', 'client'].includes(e.error)) {
      onDeviceRun.current = false;
      markOnDeviceUnavailable(speechLang(currentLanguage()));
      startRecognition(false);
      return;
    }
    if (isPermissionError(e.error)) {
      // Autorisation retirée entre-temps (ou reconnaissance vocale refusée sur iOS).
      setListening(false);
      readPermissions()
        .then(async p => {
          // Déjà accordée : refus inexpliqué, on ne relance pas (pas de boucle).
          if (p.granted) reportError('not-allowed-granted');
          else if (p.canAskAgain) await start();
          else await showBlockedFlow(deps, screen);
        })
        .catch(() => reportError('unknown'));
      return;
    }
    reportError(e.error);
  });

  // Retour dans l'app : l'utilisateur a peut-être activé le micro dans les Réglages.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s !== 'active' || !fromSettings.current) return;
      const wasInSettings = fromSettings.current;
      fromSettings.current = false;
      refreshAfterResume(deps, wasInSettings, screen).catch(() => {});
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  async function start() {
    if (busy.current) return;
    busy.current = true;
    try {
      await startWithPermission(deps, screen);
    } catch (e: any) {
      reportError(e?.code ?? 'unknown');
    } finally {
      busy.current = false;
    }
  }

  function stop() {
    try { ExpoSpeechRecognitionModule.stop(); } catch { /* déjà arrêtée */ }
  }

  return { listening, transcript, setTranscript, start, stop };
}
