import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert,
  TextInput, KeyboardAvoidingView, Platform, Animated,
} from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BilanTask, CaptureResult, Signal,
  computeRituelDemain, confirmPriorities, deleteTask, fetchPrioritiesTomorrow,
  fetchRituelBilan, logEvent, markTaskComplete,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import { setPendingRoute } from '../lib/notificationRouting';
import { enqueueTask, flushQueue, readQueue, removeQueued, subscribeQueue } from '../lib/captureQueue';
import { useDictation } from '../lib/useDictation';
import { categoryLabel, formatLocalDate } from '../lib/labels';
import { ProfilBadge } from '../lib/profils';
import PremiumGate from '../components/PremiumGate';
import SignalCard, { SIGNAL_STYLES } from '../components/SignalCard';

type Step = 1 | 2 | 3;
type Source = 'notification' | 'sms' | 'bouton';

const SOURCES: Source[] = ['notification', 'sms', 'bouton'];
const SUGGESTIONS = [
  'Une tâche qui attend ?',
  'Une idée de projet ?',
  'Un appel à passer ?',
  'Une chose qui te trotte dans la tête ?',
];
const SUGGESTION_INTERVAL_MS = 3000;
const RETRY_INTERVAL_MS      = 10_000;
const FLUSH_WAIT_MS          = 3000;
const DEMAIN_TIMEOUT_MS      = 15_000;

function close(to: Href = '/(tabs)') {
  if (router.canGoBack()) router.back();
  else router.replace(to);
}

// ─── Barre de progression ─────────────────────────────────────────────────────

function Progress({ step, onClose }: { step: Step; onClose: () => void }) {
  return (
    <View style={styles.progressRow}>
      <View style={styles.progressBar}>
        {[1, 2, 3].map(i => (
          <View key={i} style={[styles.progressSeg, i <= step && styles.progressSegOn]} />
        ))}
      </View>
      <Text style={styles.progressLabel}>{step}/3</Text>
      <TouchableOpacity onPress={onClose} hitSlop={12} accessibilityLabel="Fermer le rituel">
        <Text style={styles.closeBtn}>✕</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Étape 1 — Bilan ──────────────────────────────────────────────────────────

function StepBilan({ onNext, onSkip, onCompletedChange }: {
  onNext: () => void;
  onSkip: () => void;
  onCompletedChange: (count: number) => void;
}) {
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState(false);
  const [items,    setItems]    = useState<BilanTask[]>([]);
  const [checked,  setChecked]  = useState<Record<string, boolean>>({});
  const [initial,  setInitial]  = useState<Record<string, boolean>>({});
  const [hasSignaux, setHasSignaux] = useState(false);
  const [nbPriorites, setNbPriorites] = useState(0);

  const load = useCallback(() => {
    setLoading(true);
    setError(false);
    fetchRituelBilan()
      .then(res => {
        const all = [...res.priorites, ...res.autres];
        const init = Object.fromEntries(all.map(t => [t.taskId, t.statut === 'complete']));
        setItems(all);
        setChecked(init);
        setInitial(init);
        setHasSignaux(res.hasSignaux);
        setNbPriorites(res.priorites.length);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  // Tâches terminées pendant le rituel (pour tasks_completed_count).
  useEffect(() => {
    onCompletedChange(Object.keys(checked).filter(id => checked[id] && !initial[id]).length);
  }, [checked, initial]);

  async function toggle(taskId: string) {
    const next = !checked[taskId];
    setChecked(prev => ({ ...prev, [taskId]: next }));
    try {
      await markTaskComplete(taskId, next ? 'complete' : 'en_cours');
    } catch (e: any) {
      setChecked(prev => ({ ...prev, [taskId]: !next }));
      Alert.alert('Erreur', e.message ?? 'Mise à jour impossible');
    }
  }

  function handleNext() {
    if (hasSignaux) {
      const completes = items.slice(0, nbPriorites).filter(t => checked[t.taskId]).length;
      // Alimente toujours la statistique de confirmation de fin de journée.
      confirmPriorities(nbPriorites, completes).catch(() => {});
    }
    onNext();
  }

  if (loading) return <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />;

  if (error) {
    return (
      <View style={styles.centerBox}>
        <Text style={styles.emptyText}>Impossible de charger ton bilan.</Text>
        <TouchableOpacity style={styles.btn} onPress={load}><Text style={styles.btnText}>Réessayer</Text></TouchableOpacity>
        <TouchableOpacity onPress={onSkip}><Text style={styles.skip}>Passer</Text></TouchableOpacity>
      </View>
    );
  }

  return (
    <>
      <Text style={styles.title}>Qu'as-tu accompli aujourd'hui ?</Text>
      {items.length === 0 ? (
        <View style={styles.centerBox}>
          <Text style={styles.emptyIcon}>🌤</Text>
          <Text style={styles.emptyTitle}>Rien de prévu aujourd'hui</Text>
          <TouchableOpacity style={styles.btn} onPress={onNext}>
            <Text style={styles.btnText}>Passer à la capture</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: 16 }}>
            {items.map((t, i) => {
              const isChecked = !!checked[t.taskId];
              const style = t.signal ? (SIGNAL_STYLES[t.signal] ?? SIGNAL_STYLES.opportunite) : null;
              return (
                <TouchableOpacity
                  key={t.taskId}
                  style={[styles.taskRow, style && { backgroundColor: style.bg }]}
                  onPress={() => toggle(t.taskId)}
                  activeOpacity={0.8}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isChecked }}
                >
                  <View style={styles.flex}>
                    {style && i < nbPriorites && (
                      <Text style={[styles.taskSignal, { color: style.text }]}>{style.label}</Text>
                    )}
                    <Text style={[styles.taskText, isChecked && styles.taskTextDone]}>{t.content}</Text>
                  </View>
                  <View style={[styles.checkbox, isChecked && styles.checkboxChecked]}>
                    {isChecked && <Text style={styles.checkboxIcon}>✓</Text>}
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <TouchableOpacity style={styles.btn} onPress={handleNext}>
            <Text style={styles.btnText}>Suivant</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onSkip}><Text style={styles.skip}>Passer</Text></TouchableOpacity>
        </>
      )}
    </>
  );
}

// ─── Étape 2 — Capture en rafale ──────────────────────────────────────────────

interface Captured {
  clientTaskId: string;
  content: string;
  status: 'sending' | 'queued' | 'sent';
  result?: CaptureResult;
}

function RotatingSuggestion() {
  const [index, setIndex] = useState(0);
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

  return <Animated.Text style={[styles.subtitle, { opacity }]}>{SUGGESTIONS[index]}</Animated.Text>;
}

function StepCapture({ onNext, onSkip, onCapturedChange }: {
  onNext: () => void;
  onSkip: () => void;
  onCapturedChange: (count: number) => void;
}) {
  const [input,    setInput]    = useState('');
  const [captured, setCaptured] = useState<Captured[]>([]);
  const [leaving,  setLeaving]  = useState(false);
  // Supprimées par l'utilisateur pendant leur envoi : à effacer côté serveur dès leur arrivée.
  const deletedInFlight = useRef(new Set<string>());

  const { listening, transcript, start, stop } = useDictation(text => {
    setInput(prev => (prev.trim() ? `${prev.trim()} ${text}` : text));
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
        Alert.alert('Tâche non enregistrée', e.error);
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
        Alert.alert('Erreur', e.message ?? 'Suppression impossible');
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
      <Text style={styles.title}>Qu'as-tu en tête ?</Text>
      <RotatingSuggestion />

      <View style={styles.inputRow}>
        <TouchableOpacity
          style={[styles.micSmall, listening && styles.micSmallActive]}
          onPress={listening ? stop : start}
          accessibilityLabel={listening ? 'Arrêter la dictée' : 'Dicter une tâche'}
        >
          <Text style={styles.micSmallIcon}>{listening ? '⏹' : '🎙'}</Text>
        </TouchableOpacity>
        <TextInput
          style={styles.input}
          value={listening ? transcript : input}
          onChangeText={setInput}
          editable={!listening}
          placeholder={listening ? 'Parle maintenant…' : 'Écris ou dicte une tâche…'}
          placeholderTextColor="#666"
          returnKeyType="done"
          blurOnSubmit={false}
          onSubmitEditing={add}
          multiline
        />
        <TouchableOpacity style={[styles.addBtn, !input.trim() && styles.btnDisabled]} onPress={add} disabled={!input.trim() || listening}>
          <Text style={styles.btnText}>Ajouter</Text>
        </TouchableOpacity>
      </View>

      {queuedCount > 0 && (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineText}>
            📡 {queuedCount} tâche{queuedCount > 1 ? 's' : ''} {queuedCount > 1 ? 'seront envoyées' : 'sera envoyée'} dès que possible
          </Text>
        </View>
      )}

      <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {captured.length > 0 && <Text style={styles.sectionLabel}>Capturé ce soir</Text>}
        {captured.map(c => (
          <View key={c.clientTaskId} style={styles.capturedRow}>
            <View style={styles.flex}>
              <Text style={styles.taskText}>{c.content}</Text>
              <View style={styles.badges}>
                {c.status === 'sending' && <Text style={styles.statusText}>envoi…</Text>}
                {c.status === 'queued' && <Text style={[styles.statusText, styles.statusQueued]}>hors ligne · en attente</Text>}
                {c.status === 'sent' && c.result && (
                  <>
                    <Text style={styles.badge}>{categoryLabel(c.result.category)}</Text>
                    <ProfilBadge profilId={c.result.profilLie} style={[styles.badge, styles.badgeProfil]} />
                  </>
                )}
              </View>
            </View>
            <TouchableOpacity onPress={() => remove(c)} hitSlop={10} accessibilityLabel="Supprimer cette tâche">
              <Text style={styles.trash}>🗑</Text>
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>

      <TouchableOpacity style={styles.btn} onPress={done} disabled={leaving}>
        {leaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>J'ai tout vidé</Text>}
      </TouchableOpacity>
      <TouchableOpacity onPress={onSkip} disabled={leaving}><Text style={styles.skip}>Passer</Text></TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

// ─── Étape 3 — Demain ─────────────────────────────────────────────────────────

function StepDemain({ onFinish }: { onFinish: () => void }) {
  const [loading, setLoading] = useState(true);
  const [signaux, setSignaux] = useState<Signal[]>([]);
  const [date,    setDate]    = useState<string | null>(null);
  const [stale,   setStale]   = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEMAIN_TIMEOUT_MS);
    let cancelled = false;

    computeRituelDemain(controller.signal)
      .then(res => { if (!cancelled) { setSignaux(res.signaux); setDate(res.date); } })
      .catch(async () => {
        if (cancelled) return;
        // Échec ou plus de 15 s : priorités actuelles (le calcul continue côté serveur).
        setStale(true);
        const current = await fetchPrioritiesTomorrow().catch(() => null);
        if (!cancelled && current) { setSignaux(current.signaux); setDate(current.date); }
      })
      .finally(() => { clearTimeout(timer); if (!cancelled) setLoading(false); });

    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, []);

  if (loading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator color="#6c63ff" size="large" />
        <Text style={styles.loadingText}>Je prépare ta journée de demain…</Text>
      </View>
    );
  }

  return (
    <>
      <Text style={styles.title}>Ta journée de demain</Text>
      {date && <Text style={styles.date}>{formatLocalDate(date)}</Text>}
      <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: 16 }}>
        {stale && (
          <View style={styles.offlineBanner}>
            <Text style={styles.offlineText}>Mise à jour en cours, tu les verras à 21 h</Text>
          </View>
        )}
        {signaux.slice(0, 3).map((s, i) => <SignalCard key={s.taskId} signal={s} index={i} />)}
        {!stale && signaux.length === 0 && (
          <Text style={styles.emptyText}>Pas encore de priorités pour demain : ajoute des tâches à tes réalisations.</Text>
        )}
        <Text style={styles.closing}>C'est noté. Ton signal rouge t'attend demain matin.</Text>
      </ScrollView>
      <TouchableOpacity style={styles.btn} onPress={onFinish}>
        <Text style={styles.btnText}>Terminer</Text>
      </TouchableOpacity>
    </>
  );
}

// ─── Écran ────────────────────────────────────────────────────────────────────

function RitualScreen({ source }: { source: Source }) {
  const [step, setStep] = useState<Step>(1);
  const startedAt  = useRef(Date.now());
  const completed  = useRef(0);
  const capturedN  = useRef(0);
  const reported   = useRef(false);

  useEffect(() => { logEvent('ritual_opened', { source }); }, []);

  function reportCounts() {
    if (reported.current) return;
    reported.current = true;
    logEvent('tasks_captured_count',  { count: capturedN.current });
    logEvent('tasks_completed_count', { count: completed.current });
  }

  function next(from: Step) {
    logEvent('ritual_step_completed', { step: from });
    if (from < 3) setStep((from + 1) as Step);
  }

  function skip(from: Step) {
    logEvent('ritual_skipped', { step: from });
    if (from < 3) setStep((from + 1) as Step);
  }

  function abandon() {
    logEvent('ritual_skipped', { step });
    reportCounts();
    close();
  }

  function finish() {
    next(3);
    logEvent('ritual_completed', {
      tasks_captured_count:  capturedN.current,
      tasks_completed_count: completed.current,
      duree_s: Math.min(3600, Math.round((Date.now() - startedAt.current) / 1000)),
    });
    reportCounts();
    close('/(tabs)/priorities');
  }

  return (
    <SafeAreaView style={styles.container}>
      <Progress step={step} onClose={abandon} />
      <View style={styles.body}>
        {step === 1 && (
          <StepBilan onNext={() => next(1)} onSkip={() => skip(1)} onCompletedChange={n => { completed.current = n; }} />
        )}
        {step === 2 && (
          <StepCapture onNext={() => next(2)} onSkip={() => skip(2)} onCapturedChange={n => { capturedN.current = n; }} />
        )}
        {step === 3 && <StepDemain onFinish={finish} />}
      </View>
    </SafeAreaView>
  );
}

export default function RituelRoute() {
  const { src } = useLocalSearchParams<{ src?: string }>();
  const { user, loading } = useAuth();
  // Lien universel ou pilotage://rituel sans src : vient du SMS.
  const source: Source = SOURCES.includes(src as Source) ? (src as Source) : 'sms';

  useEffect(() => {
    if (loading || user) return;
    // Pas de session : connexion d'abord, puis retour au rituel.
    setPendingRoute(`/rituel?src=${source}` as Href);
    router.replace('/(auth)');
  }, [loading, user]);

  if (loading || !user) {
    return (
      <View style={[styles.container, styles.centerBox]}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  return (
    <PremiumGate feature="rituel" onClose={() => close()}>
      <RitualScreen source={source} />
    </PremiumGate>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  flex:      { flex: 1 },
  body:      { flex: 1, paddingHorizontal: 20, paddingBottom: 12 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20 },
  progressBar: { flex: 1, flexDirection: 'row', gap: 6 },
  progressSeg:   { flex: 1, height: 6, borderRadius: 3, backgroundColor: '#2d2d4e' },
  progressSegOn: { backgroundColor: '#E84034' },
  progressLabel: { color: '#888', fontSize: 13, fontWeight: '600', minWidth: 28 },
  closeBtn:      { color: '#888', fontSize: 22 },
  title:    { fontSize: 26, fontWeight: '700', color: '#fff', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#c4b5fd', marginBottom: 20, minHeight: 22 },
  date:     { fontSize: 13, color: '#666', marginBottom: 16 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 12 },
  emptyIcon:  { fontSize: 56 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: '#fff', marginBottom: 12 },
  emptyText:  { color: '#888', fontSize: 15, textAlign: 'center', lineHeight: 22, marginVertical: 12 },
  loadingText: { color: '#aaa', fontSize: 15, marginTop: 8 },
  taskRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#16213e', borderRadius: 14, padding: 16, marginBottom: 10,
    borderWidth: 1, borderColor: '#ffffff15',
  },
  taskSignal:   { fontSize: 12, fontWeight: '700', marginBottom: 4 },
  taskText:     { color: '#fff', fontSize: 16, lineHeight: 22 },
  taskTextDone: { color: '#888', textDecorationLine: 'line-through' },
  checkbox: {
    width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: '#6c63ff',
    alignItems: 'center', justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: '#4ade80', borderColor: '#4ade80' },
  checkboxIcon:    { color: '#0f2c1f', fontWeight: '800', fontSize: 16 },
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
  closing:      { color: '#fff', fontSize: 18, fontWeight: '600', textAlign: 'center', marginTop: 24, lineHeight: 26 },
});
