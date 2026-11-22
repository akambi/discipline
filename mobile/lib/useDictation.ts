import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { canTranscribeOnDevice, markOnDeviceUnavailable, SPEECH_LANG } from './speech';

/**
 * Dictée partagée par l'écran Capturer et le rituel : transcription sur
 * l'appareil quand c'est possible, bascule en mode réseau si le moteur local
 * échoue. `onFinal` reçoit le texte définitif.
 */
export function useDictation(onFinal: (text: string) => void) {
  const [listening,  setListening]  = useState(false);
  const [transcript, setTranscript] = useState('');
  // Session en cours lancée en mode local (pour basculer en réseau si le moteur local échoue).
  const onDeviceRun = useRef(false);
  const onFinalRef  = useRef(onFinal);
  onFinalRef.current = onFinal;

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
      markOnDeviceUnavailable();
      startRecognition(false);
      return;
    }
    setListening(false);
    Alert.alert('Reconnaissance vocale', `Erreur : ${e.message}`);
  });

  function startRecognition(onDevice: boolean) {
    onDeviceRun.current = onDevice;
    ExpoSpeechRecognitionModule.start({
      lang:           SPEECH_LANG,
      interimResults: true,
      continuous:     false,
      ...(onDevice ? { requiresOnDeviceRecognition: true } : {}),
    });
  }

  async function start() {
    setTranscript('');
    startRecognition(await canTranscribeOnDevice(SPEECH_LANG));
  }

  function stop() {
    ExpoSpeechRecognitionModule.stop();
  }

  return { listening, transcript, setTranscript, start, stop };
}
