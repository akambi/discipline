import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert,
  TextInput, KeyboardAvoidingView, Platform, Animated,
} from 'react-native';
import { CaptureResult, deleteTask } from '../lib/api';
import { enqueueTask, flushQueue, readQueue, removeQueued, subscribeQueue } from '../lib/captureQueue';
import { useSpeechInput } from '../lib/useSpeechInput';
import { categoryLabel } from '../lib/labels';
import { ProfilBadge } from '../lib/profils';
import { useTranslation } from 'react-i18next';

// Capture en rafale (dictée ou clavier, file hors ligne) : étape 2 du rituel
// et dernière étape de l'onboarding (1.5.0).

// burst.suggestions.0 … 3 (i18n).
const SUGGESTIONS = ['0', '1', '2', '3'] as const;
const SUGGESTION_INTERVAL_MS = 3000;
const RETRY_INTERVAL_MS      = 10_000;
const FLUSH_WAIT_MS          = 3000;

interface Captured {
  clientTaskId: string;
  content: string;
  status: 'sending' | 'queued' | 'sent';
  result?: CaptureResult;
}

function RotatingSuggestion() {
  const [index, setIndex] = useState(0);
  const { t } = useTranslation();
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const id = setInterval(() => {
      Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true }).start(() => {
        setIndex(i => (i + 1) % SUGGESTIONS.length);
        Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: true }).start();
      });
    }, SUGGESTION_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);

  return <Animated.Text style={[styles.subtitle, { opacity }]}>{t(`burst.suggestions.${SUGGESTIONS[index]}`)}</Animated.Text>;
}

export default function CaptureBurst({
  onNext, onSkip, onCapturedChange,
  title: titleProp, subtitle, sectionLabel: sectionProp, doneLabel: doneProp, skipLabel: skipProp,
}: {
  onNext: () => void;
  onSkip: () => void;
  onCapturedChange: (count: number) => void;
  title?: string;
  /** Sous-titre fixe ; sinon suggestions qui tournent. */
  subtitle?: string;
  sectionLabel?: string;
  doneLabel?: string;
  skipLabel?: string;
}) {
  const { t } = useTranslation();
  const title        = titleProp   ?? t('burst.title');
  const sectionLabel = sectionProp ?? t('burst.section');
  const doneLabel    = doneProp    ?? t('burst.done');
  const skipLabel    = skipProp    ?? t('common.skip');
  const [input,    setInput]    = useState('');
  const [captured, setCaptured] = useState<Captured[]>([]);
  const [leaving,  setLeaving]  = useState(false);
  // Supprimées par l'utilisateur pendant leur envoi : à effacer côté serveur dès leur arrivée.
  const deletedInFlight = useRef(new Set<string>());

  const inputRef = useRef<TextInput>(null);
  const { listening, transcript, start, stop } = useSpeechInput({
    screen: 'rituel',
    onFinal: text => setInput(prev => (prev.trim() ? `${prev.trim()} ${text}` : text)),
    onWriteInstead: () => inputRef.current?.focus(),
  });

  useEffect(() => { onCapturedChange(captured.length); }, [captured.length]);

  const markQueued = useCallback(async () => {
    const pending = new Set((await readQueue()).map(t => t.clientTaskId));
    setCaptured(prev => prev.map(c => (c.status === 'sending' && pending.has(c.clientTaskId) ? { ...c, status: 'queued' } : c)));
  }, []);

  const flush = useCallback(async () => {
    await flushQueue();
    await markQueued();
  }, [markQueued]);

  useEffect(() => {
    // Tâches restées en file d'une session précédente (hors ligne).
    readQueue().then(queue => {
      if (queue.length === 0) return;
      setCaptured(prev => [
        ...queue.filter(q => !prev.some(c => c.clientTaskId === q.clientTaskId))
          .map(q => ({ clientTaskId: q.clientTaskId, content: q.content, status: 'queued' as const })),
        ...prev,
      ]);
      flush();
    });

    const unsubscribe = subscribeQueue(e => {
      if (e.type === 'sent') {
        if (deletedInFlight.current.has(e.clientTaskId)) {
          deletedInFlight.current.delete(e.clientTaskId);
          deleteTask(e.result.taskId).catch(() => {});
          return;
        }
        setCaptured(prev => prev.map(c => (c.clientTaskId === e.clientTaskId ? { ...c, status: 'sent', result: e.result } : c)));
      } else if (e.type === 'dropped') {
        setCaptured(prev => prev.filter(c => c.clientTaskId !== e.clientTaskId));
        Alert.alert(t('burst.notSaved'), e.error);
      }
    });
    const retry = setInterval(flush, RETRY_INTERVAL_MS);
    return () => { unsubscribe(); clearInterval(retry); };
  }, [flush]);

  async function add() {
    const content = input.trim();
    if (!content) return;
    setInput('');
    const task = await enqueueTask(content);
    setCaptured(prev => [...prev, { clientTaskId: task.clientTaskId, content, status: 'sending' }]);
    flush();
  }

  async function remove(item: Captured) {
    setCaptured(prev => prev.filter(c => c.clientTaskId !== item.clientTaskId));
    if (item.status === 'sent' && item.result) {
      try {
        await deleteTask(item.result.taskId);
      } catch (e: any) {
        setCaptured(prev => [...prev, item]);
        Alert.alert(t('common.error'), e.message ?? t('burst.deleteFailed'));
      }
      return;
    }
    deletedInFlight.current.add(item.clientTaskId);
    await removeQueued(item.clientTaskId);
  }

  async function done() {
    setLeaving(true);
    if (input.trim()) await add();
    // Les tâches encore en file partiront plus tard ; on n'attend pas au-delà de 3 s.
    await Promise.race([flush(), new Promise(r => setTimeout(r, FLUSH_WAIT_MS))]);
    onNext();
  }

  const queuedCount = captured.filter(c => c.status === 'queued').length;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={60}>
      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : <RotatingSuggestion />}

      <View style={styles.inputRow}>
        <TouchableOpacity
          style={[styles.micSmall, listening && styles.micSmallActive]}
          onPress={listening ? stop : start}
          accessibilityLabel={listening ? t('burst.stopDictation') : t('burst.dictate')}
        >
          <Text style={styles.micSmallIcon}>{listening ? '⏹' : '🎙'}</Text>
        </TouchableOpacity>
        <TextInput
          ref={inputRef}
          style={styles.input}
          value={listening ? transcript : input}
          onChangeText={setInput}
          editable={!listening}
          placeholder={listening ? t('burst.speakNow') : t('burst.placeholder')}
          placeholderTextColor="#666"
          returnKeyType="done"
          blurOnSubmit={false}
          onSubmitEditing={add}
          multiline
        />
        <TouchableOpacity style={[styles.addBtn, !input.trim() && styles.btnDisabled]} onPress={add} disabled={!input.trim() || listening}>
          <Text style={styles.btnText}>{t('common.add')}</Text>
        </TouchableOpacity>
      </View>

      {queuedCount > 0 && (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineText}>
            {t('burst.queued', { count: queuedCount })}
          </Text>
        </View>
      )}

      <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {captured.length > 0 && <Text style={styles.sectionLabel}>{sectionLabel}</Text>}
        {captured.map(c => (
          <View key={c.clientTaskId} style={styles.capturedRow}>
            <View style={styles.flex}>
              <Text style={styles.taskText}>{c.content}</Text>
              <View style={styles.badges}>
                {c.status === 'sending' && <Text style={styles.statusText}>{t('burst.sending')}</Text>}
                {c.status === 'queued' && <Text style={[styles.statusText, styles.statusQueued]}>{t('burst.offline')}</Text>}
                {c.status === 'sent' && c.result && (
                  <>
                    <Text style={styles.badge}>{categoryLabel(c.result.category)}</Text>
                    <ProfilBadge profilId={c.result.profilLie} style={[styles.badge, styles.badgeProfil]} />
                  </>
                )}
              </View>
            </View>
            <TouchableOpacity onPress={() => remove(c)} hitSlop={10} accessibilityLabel={t('burst.deleteTask')}>
              <Text style={styles.trash}>🗑</Text>
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>

      <TouchableOpacity style={styles.btn} onPress={done} disabled={leaving}>
        {leaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{doneLabel}</Text>}
      </TouchableOpacity>
      <TouchableOpacity onPress={onSkip} disabled={leaving}><Text style={styles.skip}>{skipLabel}</Text></TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex:      { flex: 1 },
  title:    { fontSize: 26, fontWeight: '700', color: '#fff', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#c4b5fd', marginBottom: 20, minHeight: 22 },
  taskText:     { color: '#fff', fontSize: 16, lineHeight: 22 },
  btn: {
    backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 16, paddingHorizontal: 32,
    alignItems: 'center', alignSelf: 'stretch', marginTop: 8,
  },
  btnDisabled: { opacity: 0.4 },
  btnText:     { color: '#fff', fontSize: 17, fontWeight: '700' },
  skip:        { color: '#888', fontSize: 15, textAlign: 'center', paddingVertical: 12 },
  inputRow:    { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginBottom: 12 },
  micSmall: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: '#16213e',
    borderWidth: 2, borderColor: '#6c63ff', alignItems: 'center', justifyContent: 'center',
  },
  micSmallActive: { backgroundColor: '#6c63ff', borderColor: '#fff' },
  micSmallIcon:   { fontSize: 24 },
  input: {
    flex: 1, backgroundColor: '#16213e', color: '#fff', fontSize: 16,
    paddingHorizontal: 14, paddingVertical: 14, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e', minHeight: 52, maxHeight: 120,
  },
  addBtn: { backgroundColor: '#6c63ff', borderRadius: 12, paddingHorizontal: 14, height: 52, justifyContent: 'center' },
  offlineBanner: { backgroundColor: '#3a2a12', borderRadius: 10, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#78350f' },
  offlineText:   { color: '#fbbf24', fontSize: 14 },
  sectionLabel:  { color: '#888', fontSize: 13, fontWeight: '600', textTransform: 'uppercase', marginBottom: 8, marginTop: 4 },
  capturedRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#16213e', borderRadius: 12, padding: 14, marginBottom: 8,
  },
  badges:       { flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' },
  badge: {
    backgroundColor: '#2d2d4e', color: '#aaa', fontSize: 12,
    paddingVertical: 3, paddingHorizontal: 10, borderRadius: 10, overflow: 'hidden',
  },
  badgeProfil:  { backgroundColor: '#4c1d95', color: '#c4b5fd' },
  statusText:   { color: '#888', fontSize: 12, fontStyle: 'italic' },
  statusQueued: { color: '#fbbf24' },
  trash:        { fontSize: 18 },
});
