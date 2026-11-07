import { useState, useCallback, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, TextInput,
  ScrollView, ActivityIndicator, Alert, Platform,
  KeyboardAvoidingView, TouchableWithoutFeedback, Keyboard,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { captureTask } from '../../lib/api';
import { ProfilBadge, useProfilNames } from '../../lib/profils';
import { categoryLabel } from '../../lib/labels';
import { canTranscribeOnDevice, markOnDeviceUnavailable, SPEECH_LANG } from '../../lib/speech';
import { SafeAreaView } from 'react-native-safe-area-context';
import PremiumGate from '../../components/PremiumGate';

type Screen = 'capture' | 'confirm';

function CaptureScreen() {
  const { refreshProfilNames } = useProfilNames();
  // Réalisation créée ou supprimée ailleurs : liste des noms à jour pour l'étiquette du résultat.
  useFocusEffect(useCallback(() => { refreshProfilNames(); }, [refreshProfilNames]));
  const [screen,     setScreen]     = useState<Screen>('capture');
  const [listening,  setListening]  = useState(false);
  const [transcript, setTranscript] = useState('');
  const [editedText, setEditedText] = useState('');
  const [loading,    setLoading]    = useState(false);
  const [result,     setResult]     = useState<{ category: string; profilLie: string | null } | null>(null);

  useSpeechRecognitionEvent('start',  () => setListening(true));
  useSpeechRecognitionEvent('end',    () => setListening(false));
  useSpeechRecognitionEvent('result', e => {
    const text = e.results[0]?.transcript ?? '';
    setTranscript(text);
    if (e.isFinal && text) {
      setEditedText(text);
      setScreen('confirm');
    }
  });
  // Session en cours lancée en mode local (pour basculer en réseau si le moteur local échoue).
  const onDeviceRun = useRef(false);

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
      lang:          SPEECH_LANG,
      interimResults: true,
      continuous:     false,
      ...(onDevice ? { requiresOnDeviceRecognition: true } : {}),
    });
  }

  async function startListening() {
    setTranscript('');
    setResult(null);
    startRecognition(await canTranscribeOnDevice(SPEECH_LANG));
  }

  function stopListening() {
    ExpoSpeechRecognitionModule.stop();
  }

  async function handleConfirm() {
    if (!editedText.trim()) return;
    setLoading(true);
    try {
      const res = await captureTask(editedText.trim());
      setResult({ category: res.category, profilLie: res.profilLie });
    } catch (e: any) {
      Alert.alert('Erreur', e.message ?? 'Impossible de sauvegarder la tâche');
    } finally {
      setLoading(false);
    }
  }

  function handleReset() {
    setScreen('capture');
    setTranscript('');
    setEditedText('');
    setResult(null);
  }

  if (screen === 'confirm') {
    return (
      <SafeAreaView style={styles.container}>
        <KeyboardAvoidingView
          style={styles.flexFull}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
            <View style={styles.content}>
              <Text style={styles.header}>Confirmer la tâche</Text>

              {result ? (
                <View style={styles.resultBox}>
                  <Text style={styles.resultTitle}>✅ Tâche sauvegardée</Text>
                  <View style={styles.badges}>
                    <Text style={styles.badge}>{categoryLabel(result.category)}</Text>
                    <ProfilBadge profilId={result.profilLie} style={[styles.badge, styles.badgeProfil]} />
                  </View>
                  <TouchableOpacity style={styles.btn} onPress={handleReset}>
                    <Text style={styles.btnText}>Capturer une autre tâche</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <TextInput
                    style={styles.editInput}
                    value={editedText}
                    onChangeText={setEditedText}
                    multiline
                    autoFocus
                    placeholder="Modifie le texte si nécessaire…"
                    placeholderTextColor="#666"
                  />
                  <View style={styles.row}>
                    <TouchableOpacity style={[styles.btn, styles.btnSecondary]} onPress={handleReset}>
                      <Text style={[styles.btnText, { color: '#aaa' }]}>Recommencer</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btn, !editedText.trim() && styles.btnDisabled]}
                      onPress={handleConfirm}
                      disabled={!editedText.trim() || loading}
                    >
                      {loading
                        ? <ActivityIndicator color="#fff" />
                        : <Text style={styles.btnText}>Envoyer</Text>
                      }
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </TouchableWithoutFeedback>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flexFull}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={styles.content}>
            <Text style={styles.header}>Capturer une tâche</Text>
            <Text style={styles.subtitle}>Appuie sur le micro et dicte ta tâche</Text>

            <TouchableOpacity
              style={[styles.micBtn, listening && styles.micBtnActive]}
              onPress={listening ? stopListening : startListening}
              activeOpacity={0.8}
            >
              <Text style={styles.micIcon}>{listening ? '⏹' : '🎙'}</Text>
            </TouchableOpacity>

            {listening && (
              <Text style={styles.listeningLabel}>Écoute en cours…</Text>
            )}

            {listening ? (
              transcript ? (
                <ScrollView style={styles.transcriptBox} contentContainerStyle={{ padding: 16 }}>
                  <Text style={styles.transcriptText}>{transcript}</Text>
                </ScrollView>
              ) : (
                <Text style={styles.hint}>Parle maintenant…</Text>
              )
            ) : (
              !transcript && <Text style={styles.hint}>Ou tape ta tâche directement :</Text>
            )}

            {!listening && (
              <TextInput
                style={styles.typeInput}
                placeholder="Taper une tâche manuellement…"
                placeholderTextColor="#666"
                value={transcript}
                onChangeText={t => { setTranscript(t); setEditedText(t); }}
                multiline
                returnKeyType="done"
                onSubmitEditing={() => transcript && setScreen('confirm')}
              />
            )}

            {!listening && transcript ? (
              <TouchableOpacity style={styles.btn} onPress={() => { setEditedText(transcript); setScreen('confirm'); }}>
                <Text style={styles.btnText}>Continuer →</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: '#1a1a2e' },
  flexFull:    { flex: 1 },
  content:     { flex: 1, width: '100%', padding: 24, alignItems: 'center' },
  header:      { fontSize: 26, fontWeight: '700', color: '#fff', marginBottom: 8, alignSelf: 'flex-start' },
  subtitle:    { fontSize: 15, color: '#888', marginBottom: 48, alignSelf: 'flex-start' },
  micBtn: {
    width: 160, height: 160, borderRadius: 80,
    backgroundColor: '#16213e', alignItems: 'center', justifyContent: 'center',
    borderWidth: 3, borderColor: '#6c63ff', marginBottom: 24,
    shadowColor: '#6c63ff', shadowOpacity: 0.4, shadowRadius: 20, shadowOffset: { width: 0, height: 0 },
  },
  micBtnActive: { backgroundColor: '#6c63ff', borderColor: '#fff' },
  micIcon:      { fontSize: 72 },
  listeningLabel: { color: '#6c63ff', fontSize: 16, marginBottom: 16 },
  transcriptBox: {
    backgroundColor: '#16213e', borderRadius: 12,
    width: '100%', maxHeight: 160, marginBottom: 24,
  },
  transcriptText: { color: '#fff', fontSize: 17, lineHeight: 26 },
  hint:     { color: '#555', fontSize: 14, marginBottom: 16 },
  typeInput: {
    width: '100%', backgroundColor: '#16213e', color: '#fff',
    fontSize: 17, padding: 16, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e', marginBottom: 16,
    minHeight: 80,
  },
  editInput: {
    width: '100%', backgroundColor: '#16213e', color: '#fff',
    fontSize: 18, padding: 16, borderRadius: 12,
    borderWidth: 1, borderColor: '#6c63ff', marginBottom: 24,
    minHeight: 120,
  },
  btn: {
    backgroundColor: '#6c63ff', borderRadius: 12,
    paddingVertical: 16, paddingHorizontal: 32,
    alignItems: 'center', marginBottom: 12, minWidth: 140,
  },
  btnSecondary: { backgroundColor: '#16213e', borderWidth: 1, borderColor: '#444' },
  btnDisabled:  { opacity: 0.4 },
  btnText:      { color: '#fff', fontSize: 17, fontWeight: '700' },
  row:          { flexDirection: 'row', gap: 12 },
  resultBox:    { alignItems: 'center', marginTop: 40 },
  resultTitle:  { fontSize: 22, fontWeight: '700', color: '#4ade80', marginBottom: 20 },
  badges:       { flexDirection: 'row', gap: 8, marginBottom: 32 },
  badge: {
    backgroundColor: '#2d2d4e', color: '#aaa',
    paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20, fontSize: 14,
  },
  badgeProfil: { backgroundColor: '#4c1d95', color: '#c4b5fd' },
});

// Capture IA, priorités du jour : réservées au premium (vérifié aussi côté serveur).
export default function CaptureScreenTab() {
  return (
    <PremiumGate feature="capture">
      <CaptureScreen />
    </PremiumGate>
  );
}
