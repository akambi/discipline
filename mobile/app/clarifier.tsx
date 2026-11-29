import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, AppState, Linking,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ApiError, ClarificationMode, ClarificationSession, ClarificationTour, PremiumRequiredError, Profil, Synthese,
  answerClarification, createProfils, fetchProfils, getClarification, startClarification,
  updateProfil, validateClarification,
} from '../lib/api';
import { uuidv4 } from '../lib/captureQueue';
import { useSpeechInput } from '../lib/useSpeechInput';
import { useAuth } from '../lib/auth';
import { displayNameOf, useProfilNames } from '../lib/profils';
import { formatDeadline } from '../lib/labels';
import DeadlinePicker from '../components/DeadlinePicker';

// Entretien de clarification d'une réalisation (1.5.0, spec §2). Une question
// ouverte (voix par défaut, texte possible), 0 à 3 relances de l'IA, une
// synthèse à valider. Le brouillon est gardé sur l'appareil : rien n'est
// perdu sans réseau ou si l'app est fermée.

type Phase = 'ouverte' | 'question' | 'synthese' | 'correction' | 'detresse' | 'hors_sujet';
type Field = 'title' | 'why' | 'mainObstacle' | 'lever';

const MODES: ClarificationMode[] = ['onboarding', 'nouvelle', 'preciser', 'verification', 'obstacle'];
const SLOW_MS = 15_000;
const EMPTY: Synthese = { title: '', why: '', mainObstacle: '', lever: '', deadline: null };

const LABELS: Record<Field, string> = {
  title: 'Réalisation', why: 'Pourquoi', mainObstacle: 'Obstacle principal', lever: 'Levier',
};

interface Draft {
  clarificationId?: string;
  text: string;
  pending?: { tourId: string; texte?: string; option?: string; passer?: boolean };
}

const draftKey = (mode: string, profilId?: string) => `clarification_draft:${mode}:${profilId || 'new'}`;

function openQuestion(mode: ClarificationMode, title?: string) {
  if (mode === 'obstacle') return `Qu'est-ce qui te bloque le plus aujourd'hui pour « ${title} » ?`;
  if (mode === 'verification' || mode === 'preciser') return 'Dis-moi en quelques mots ce que tu veux accomplir et ce qui te freine.';
  return "Qu'est-ce que tu veux accomplir dans les 12 prochains mois, et pourquoi c'est important pour toi ?";
}

export default function ClarifierScreen() {
  const params = useLocalSearchParams<{ mode?: string; profilId?: string; from?: string }>();
  const mode: ClarificationMode = MODES.includes(params.mode as ClarificationMode) ? (params.mode as ClarificationMode) : 'nouvelle';
  const profilId = params.profilId || undefined;
  const { user } = useAuth();
  const { refreshProfilNames } = useProfilNames();

  const [phase,     setPhase]     = useState<Phase>('ouverte');
  const [text,      setText]      = useState('');
  const [tour,      setTour]      = useState<ClarificationTour | null>(null);
  const [session,   setSession]   = useState<string | null>(null);
  const [synthese,  setSynthese]  = useState<Synthese>(EMPTY);
  const [proposed,  setProposed]  = useState<Synthese | null>(null);
  const [loading,   setLoading]   = useState(false);
  const [slow,      setSlow]      = useState(false);
  const [offline,   setOffline]   = useState(false);
  const [iaErrors,  setIaErrors]  = useState(0);
  const [goalTitle, setGoalTitle] = useState('');
  const [field,     setField]     = useState<Field | 'text'>('text');
  const pending = useRef<Draft['pending']>(undefined);
  const key = draftKey(mode, profilId);

  const inputRefs = useRef<Partial<Record<Field | 'text', TextInput | null>>>({});
  const { listening, transcript, start, stop } = useSpeechInput({
    screen: 'clarification',
    onFinal: spoken => {
      const add = (prev: string) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken);
      if (field === 'text') setText(add);
      else setSynthese(s => ({ ...s, [field]: add(s[field]) }));
    },
    onWriteInstead: () => inputRefs.current[field]?.focus(),
  });

  const saveDraft = useCallback((d: Draft) => { AsyncStorage.setItem(key, JSON.stringify(d)).catch(() => {}); }, [key]);
  const clearDraft = useCallback(() => { AsyncStorage.removeItem(key).catch(() => {}); }, [key]);

  function show(s: ClarificationSession) {
    setSession(s.clarificationId);
    const t = s.tour;
    setTour(t);
    setText('');
    if (!t) return;
    if (t.type === 'question') setPhase('question');
    else if (t.type === 'synthese') { setSynthese(t.synthese); setProposed(t.synthese); setPhase('synthese'); }
    else setPhase(t.type);
    if (t.type === 'detresse' || t.type === 'hors_sujet') clearDraft();
    else saveDraft({ clarificationId: s.clarificationId, text: '' });
  }

  // Reprise d'un brouillon, préremplissage depuis la réalisation existante.
  useEffect(() => {
    (async () => {
      let profilTitle = '';
      let prefill = '';
      if (profilId) {
        const p = (await fetchProfils().catch(() => ({ profils: [] as Profil[] }))).profils.find(x => x.profilId === profilId);
        if (p) {
          profilTitle = displayNameOf(p);
          const obstacle = p.mainObstacle || p.contrainte;
          if (mode !== 'obstacle') prefill = `${profilTitle}${obstacle ? `. Ce qui me freine : ${obstacle}` : ''}`;
        }
      }
      setGoalTitle(profilTitle);
      const raw = await AsyncStorage.getItem(key).catch(() => null);
      const draft: Draft | null = raw ? JSON.parse(raw) : null;
      if (draft?.clarificationId) {
        try {
          const s = await getClarification(draft.clarificationId);
          if (s.statut === 'en_cours') {
            show(s);
            if (draft.pending) { pending.current = draft.pending; setText(draft.pending.texte ?? ''); }
            return;
          }
        } catch { /* hors ligne : on garde le texte */ }
      }
      setText(draft?.text || prefill);
    })();
  }, []);

  // Retour au premier plan : nouvel essai de l'envoi en attente.
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => { if (st === 'active' && offline && !loading) send(); });
    return () => sub.remove();
  }, [offline, loading]);

  function handleError(e: any) {
    if (e instanceof PremiumRequiredError) { router.back(); return; }
    if (e instanceof ApiError) {
      const code = (e as ApiError & { code?: string }).code;
      if (e.status === 429 || code === 'max_actives') {
        Alert.alert('Pas maintenant', e.message, [{ text: 'OK', onPress: () => router.back() }]);
        return;
      }
      if (e.status >= 500) {
        setIaErrors(n => n + 1);
        Alert.alert('Oups', e.message || "Je n'ai pas pu analyser ta réponse. Réessaie dans un instant.");
        return;
      }
      Alert.alert('Erreur', e.message);
      return;
    }
    // Échec réseau (TypeError) : la réponse est gardée, reprise possible.
    setOffline(true);
  }

  async function send(answer?: { texte?: string; option?: string; passer?: boolean }) {
    if (loading) return;
    const payload = answer ?? pending.current ?? { texte: text.trim() };
    if (!session && !payload.texte) return;
    const tourId = pending.current?.tourId ?? uuidv4();
    pending.current = { ...payload, tourId };
    saveDraft({ clarificationId: session ?? undefined, text: payload.texte ?? '', pending: pending.current });
    setLoading(true);
    setOffline(false);
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    try {
      const s = session
        ? await answerClarification(session, payload, tourId)
        : await startClarification(mode, payload.texte ?? '', profilId);
      pending.current = undefined;
      setIaErrors(0);
      show(s);
    } catch (e) {
      if (!session) pending.current = undefined; // le démarrage n'a pas d'identifiant de tour
      handleError(e);
    } finally {
      clearTimeout(timer);
      setLoading(false);
      setSlow(false);
    }
  }

  async function finish(corrigee: boolean) {
    if (!synthese.title.trim()) { Alert.alert('Il manque la réalisation', 'Écris en une phrase ce que tu veux accomplir.'); return; }
    setLoading(true);
    try {
      let profil;
      if (session) {
        // « Pourquoi » rempli dans la synthèse : pas une correction (aucun nouvel appel IA).
        const onlyWhy = !!proposed && (['title', 'mainObstacle', 'lever', 'deadline'] as const).every(k => (proposed[k] ?? '') === (synthese[k] ?? ''));
        ({ profil } = await validateClarification(session, synthese, corrigee && !onlyWhy));
      } else if (profilId) {
        ({ profil } = await updateProfil(profilId, synthese));
      } else {
        ({ profils: [profil] } = await createProfils([synthese]));
      }
      clearDraft();
      await refreshProfilNames();
      if (mode === 'onboarding') {
        router.replace({ pathname: '/(onboarding)/priorites', params: { profilId: profil.profilId } });
      } else if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)');
      }
    } catch (e) {
      handleError(e);
    } finally {
      setLoading(false);
    }
  }

  function close() {
    if (mode === 'onboarding') { router.replace('/(tabs)'); return; }
    if (router.canGoBack()) router.back(); else router.replace('/(tabs)');
  }

  function confirmClose() {
    if (phase === 'detresse' || phase === 'hors_sujet') { close(); return; }
    Alert.alert('Quitter l\'entretien ?', 'Tes réponses sont gardées : tu pourras reprendre où tu en étais.', [
      { text: 'Continuer', style: 'cancel' },
      { text: 'Quitter', onPress: () => { saveDraft({ clarificationId: session ?? undefined, text, pending: pending.current }); close(); } },
    ]);
  }

  function mic(target: Field | 'text') {
    if (listening) { stop(); return; }
    setField(target);
    start();
  }

  // ─── Rendu ────────────────────────────────────────────────────────────────

  const isFrance = (user?.timezone ?? '').startsWith('Europe/Paris');

  function answerBox(placeholder: string, onSubmit: () => void, submitLabel = 'Envoyer') {
    const value = listening && field === 'text' ? transcript : text;
    return (
      <>
        <TouchableOpacity
          style={[styles.micBig, listening && field === 'text' && styles.micOn]}
          onPress={() => mic('text')}
          accessibilityLabel={listening ? 'Arrêter la dictée' : 'Répondre à voix haute'}
        >
          <Text style={styles.micBigIcon}>{listening && field === 'text' ? '⏹' : '🎙'}</Text>
        </TouchableOpacity>
        <Text style={styles.micHint}>{listening ? 'Je t\'écoute…' : 'Appuie et parle, ou écris ci-dessous'}</Text>
        <TextInput
          ref={el => { inputRefs.current.text = el; }}
          style={styles.answer}
          value={value}
          onChangeText={setText}
          editable={!listening && !loading}
          placeholder={placeholder}
          placeholderTextColor="#666"
          multiline
        />
        {offline && (
          <View style={styles.offline}>
            <Text style={styles.offlineText}>Pas de connexion. Ta réponse est gardée, on reprend dès que tu es en ligne.</Text>
          </View>
        )}
        <TouchableOpacity
          style={[styles.btn, (text.trim().length < 3 || loading) && styles.btnDisabled]}
          onPress={onSubmit}
          disabled={text.trim().length < 3 || loading || listening}
        >
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{offline ? 'Réessayer' : submitLabel}</Text>}
        </TouchableOpacity>
        {loading && <Text style={styles.thinking}>{slow ? 'C\'est plus long que prévu…' : 'Je réfléchis à ta réponse…'}</Text>}
        {slow && (
          <TouchableOpacity onPress={() => { setLoading(false); send(); }}><Text style={styles.link}>Réessayer</Text></TouchableOpacity>
        )}
        {iaErrors >= 2 && (
          <TouchableOpacity onPress={() => { setSynthese({ ...EMPTY, title: goalTitle }); setPhase('correction'); }}>
            <Text style={styles.link}>Remplir moi-même</Text>
          </TouchableOpacity>
        )}
      </>
    );
  }

  function editableField(f: Field, multiline = true) {
    const value = listening && field === f ? transcript : synthese[f];
    return (
      <View style={styles.editRow}>
        <TextInput
          ref={el => { inputRefs.current[f] = el; }}
          style={styles.editInput}
          value={value}
          onChangeText={v => setSynthese(s => ({ ...s, [f]: v }))}
          editable={!listening}
          placeholder={f === 'why' ? 'Pourquoi c\'est important pour toi ?' : LABELS[f]}
          placeholderTextColor="#777"
          multiline={multiline}
        />
        <TouchableOpacity style={[styles.micSmall, listening && field === f && styles.micOn]} onPress={() => mic(f)} accessibilityLabel={`Dicter : ${LABELS[f]}`}>
          <Text style={styles.micSmallIcon}>{listening && field === f ? '⏹' : '🎙'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  let content: ReactNode;
  if (phase === 'ouverte') {
    content = (
      <>
        {mode === 'onboarding' && <Text style={styles.kicker}>Ta première réalisation</Text>}
        <Text style={styles.title}>{openQuestion(mode, goalTitle)}</Text>
        {answerBox('Ex. Acheter une maison… parce que…', () => send({ texte: text.trim() }))}
      </>
    );
  } else if (phase === 'question' && tour?.type === 'question') {
    content = (
      <>
        <Text style={styles.kicker}>Question {tour.numero} sur 3 au maximum</Text>
        <Text style={styles.title}>{tour.question}</Text>
        {tour.options.length > 0 && (
          <View style={styles.options}>
            {tour.options.map(o => (
              <TouchableOpacity key={o} style={styles.option} onPress={() => send({ option: o })} disabled={loading}>
                <Text style={styles.optionText}>{o}</Text>
              </TouchableOpacity>
            ))}
            <Text style={styles.optionsHint}>Autre : réponds avec tes mots ci-dessous.</Text>
          </View>
        )}
        {answerBox('Ta réponse…', () => send({ texte: text.trim() }))}
        <TouchableOpacity onPress={() => send({ passer: true })} disabled={loading}>
          <Text style={styles.skip}>Passer cette question</Text>
        </TouchableOpacity>
      </>
    );
  } else if (phase === 'synthese') {
    const whyEmpty = !synthese.why.trim();
    content = (
      <>
        <Text style={styles.kicker}>Voici ce que j'ai compris</Text>
        <View style={styles.block}>
          <Text style={styles.blockLabel}>{LABELS.title}</Text>
          <Text style={styles.blockValue}>{synthese.title}</Text>
          {synthese.deadline && <Text style={styles.deadline}>Échéance : {formatDeadline(synthese.deadline)}</Text>}
        </View>
        {/* « Pourquoi » vide : affiché vide et mis en évidence, rempli ici sans relance de l'IA. */}
        <View style={[styles.block, whyEmpty && styles.blockHighlight]}>
          <Text style={[styles.blockLabel, whyEmpty && styles.blockLabelHighlight]}>{LABELS.why}</Text>
          {editableField('why')}
        </View>
        <View style={styles.block}>
          <Text style={styles.blockLabel}>{LABELS.mainObstacle}</Text>
          <Text style={styles.blockValue}>{synthese.mainObstacle || '—'}</Text>
        </View>
        <View style={styles.block}>
          <Text style={styles.blockLabel}>{LABELS.lever}</Text>
          <Text style={styles.blockValue}>{synthese.lever || '—'}</Text>
        </View>
        <TouchableOpacity style={styles.btn} onPress={() => finish(false)} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>C'est ça</Text>}
        </TouchableOpacity>
        <TouchableOpacity style={styles.btnSecondary} onPress={() => setPhase('correction')} disabled={loading}>
          <Text style={styles.btnSecondaryText}>Corriger</Text>
        </TouchableOpacity>
      </>
    );
  } else if (phase === 'correction') {
    content = (
      <>
        <Text style={styles.kicker}>Corrige librement</Text>
        {(['title', 'why', 'mainObstacle', 'lever'] as Field[]).map(f => (
          <View key={f} style={styles.block}>
            <Text style={styles.blockLabel}>{LABELS[f]}</Text>
            {editableField(f, f !== 'title')}
          </View>
        ))}
        <View style={styles.block}>
          <DeadlinePicker value={synthese.deadline} onChange={deadline => setSynthese(s => ({ ...s, deadline }))} />
        </View>
        <TouchableOpacity style={styles.btn} onPress={() => finish(true)} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Enregistrer</Text>}
        </TouchableOpacity>
        {proposed && (
          <TouchableOpacity onPress={() => { setSynthese(proposed); setPhase('synthese'); }}>
            <Text style={styles.skip}>Annuler les corrections</Text>
          </TouchableOpacity>
        )}
      </>
    );
  } else if (phase === 'detresse') {
    content = (
      <View style={styles.center}>
        <Text style={styles.title}>Ce que tu vis a l'air lourd.</Text>
        <Text style={styles.body}>
          Tu n'as pas à le porter seul·e. Parle à quelqu'un dès maintenant, gratuitement, 24 h sur 24 :
          {isFrance ? ' le 3114 (numéro national de prévention du suicide).' : ' le 988, par appel ou par texto.'}
        </Text>
        <TouchableOpacity style={styles.btn} onPress={() => Linking.openURL(isFrance ? 'tel:3114' : 'tel:988')}>
          <Text style={styles.btnText}>Appeler le {isFrance ? '3114' : '988'}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={close}><Text style={styles.skip}>Fermer</Text></TouchableOpacity>
      </View>
    );
  } else {
    content = (
      <View style={styles.center}>
        <Text style={styles.title}>On reprendra plus tard</Text>
        <Text style={styles.body}>Je suis là pour t'aider à préciser un objectif personnel. Reviens quand tu veux.</Text>
        <TouchableOpacity style={styles.btn} onPress={close}><Text style={styles.btnText}>Fermer</Text></TouchableOpacity>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={confirmClose} hitSlop={12} accessibilityLabel="Fermer l'entretien">
          <Text style={styles.close}>✕</Text>
        </TouchableOpacity>
      </View>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {content}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  flex:      { flex: 1 },
  header:    { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 20, paddingTop: 8 },
  close:     { color: '#888', fontSize: 22 },
  content:   { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 32 },
  center:    { flex: 1, justifyContent: 'center' },
  kicker:    { color: '#c4b5fd', fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginTop: 12, marginBottom: 8 },
  title:     { color: '#fff', fontSize: 24, fontWeight: '700', lineHeight: 32, marginBottom: 20 },
  body:      { color: '#ccc', fontSize: 16, lineHeight: 24, marginBottom: 24 },
  micBig: {
    alignSelf: 'center', width: 120, height: 120, borderRadius: 60, backgroundColor: '#16213e',
    borderWidth: 3, borderColor: '#6c63ff', alignItems: 'center', justifyContent: 'center', marginTop: 4,
  },
  micOn:      { backgroundColor: '#6c63ff', borderColor: '#fff' },
  micBigIcon: { fontSize: 52 },
  micHint:    { color: '#888', fontSize: 13, textAlign: 'center', marginTop: 10, marginBottom: 14 },
  answer: {
    backgroundColor: '#16213e', color: '#fff', fontSize: 17, padding: 16, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e', minHeight: 100, textAlignVertical: 'top',
  },
  options:     { marginBottom: 16 },
  option:      { backgroundColor: '#2e1065', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 8 },
  optionText:  { color: '#ede9fe', fontSize: 16, fontWeight: '600' },
  optionsHint: { color: '#777', fontSize: 13, marginTop: 4 },
  offline:     { backgroundColor: '#3a2a12', borderRadius: 10, padding: 12, marginTop: 12, borderWidth: 1, borderColor: '#78350f' },
  offlineText: { color: '#fbbf24', fontSize: 14, lineHeight: 20 },
  btn:         { backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 16 },
  btnDisabled: { opacity: 0.4 },
  btnText:     { color: '#fff', fontSize: 17, fontWeight: '700' },
  btnSecondary: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 10, borderWidth: 1, borderColor: '#444' },
  btnSecondaryText: { color: '#ccc', fontSize: 16, fontWeight: '600' },
  thinking:    { color: '#aaa', fontSize: 14, textAlign: 'center', marginTop: 10 },
  link:        { color: '#a5a0ff', fontSize: 15, fontWeight: '600', textAlign: 'center', paddingVertical: 10 },
  skip:        { color: '#888', fontSize: 15, textAlign: 'center', paddingVertical: 14 },
  block:       { backgroundColor: '#16213e', borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: '#2d2d4e' },
  blockHighlight:      { borderColor: '#fbbf24', borderWidth: 2, backgroundColor: '#2a2410' },
  blockLabel:          { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  blockLabelHighlight: { color: '#fbbf24' },
  blockValue:  { color: '#fff', fontSize: 16, lineHeight: 23 },
  deadline:    { color: '#c4b5fd', fontSize: 14, marginTop: 6 },
  editRow:     { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  editInput:   { flex: 1, color: '#fff', fontSize: 16, lineHeight: 22, paddingVertical: 4, minHeight: 28 },
  micSmall: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#1a1a2e',
    borderWidth: 2, borderColor: '#6c63ff', alignItems: 'center', justifyContent: 'center',
  },
  micSmallIcon: { fontSize: 18 },
});
