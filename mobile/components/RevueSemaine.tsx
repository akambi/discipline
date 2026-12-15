import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import { logEvent, postRevue, Revue, RevueAnswer, setProfilStatus } from '../lib/api';
import { useSpeechInput } from '../lib/useSpeechInput';
import { useTranslation } from 'react-i18next';

// Revue de la semaine (1.5.0, spec §4 bis b) : remplace le bilan du rituel le
// jour de revue. Pour chaque réalisation active : ce qui a avancé, est-ce
// toujours la priorité, l'obstacle est-il toujours le même. Chaque étape peut
// être passée ; durée visée < 2 minutes.

type Question = 1 | 2 | 3;

export default function RevueSemaine({ revue, onDone, onSkip }: { revue: Revue; onDone: () => void; onSkip: () => void }) {
  const [index,    setIndex]    = useState(0);
  const [question, setQuestion] = useState<Question>(1);
  const [note,     setNote]     = useState('');
  const answers   = useRef<Record<string, RevueAnswer>>({});
  const startedAt = useRef(Date.now());
  const { t } = useTranslation();

  const r = revue.realisations[index];
  const noteRef = useRef<TextInput>(null);
  const { listening, transcript, start, stop } = useSpeechInput({
    screen: 'revue',
    onFinal: text => setNote(prev => (prev.trim() ? `${prev.trim()} ${text}` : text)),
    onWriteInstead: () => noteRef.current?.focus(),
  });

  useEffect(() => { logEvent('weekly_review_opened'); }, []);

  function answer(patch: Partial<RevueAnswer>) {
    answers.current[r.profilId] = { ...(answers.current[r.profilId] ?? { profilId: r.profilId }), ...patch };
  }

  async function finish() {
    const list = Object.values(answers.current);
    if (list.length > 0) await postRevue(list).catch(() => {});
    logEvent('weekly_review_completed', {
      count: list.length,
      duree_s: Math.min(3600, Math.round((Date.now() - startedAt.current) / 1000)),
    });
    onDone();
  }

  function nextRealisation() {
    if (index + 1 < revue.realisations.length) {
      setIndex(index + 1);
      setQuestion(1);
      setNote('');
    } else {
      finish();
    }
  }

  function afterQ2() {
    if (r.mainObstacle) setQuestion(3);
    else nextRealisation();
  }

  function openClarifier(mode: 'preciser' | 'obstacle') {
    router.push({ pathname: '/clarifier', params: { mode, profilId: r.profilId, from: 'revue' } });
  }

  async function pause() {
    try {
      await setProfilStatus(r.profilId, 'en_pause');
      answer({ toujoursPriorite: false });
      nextRealisation();
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message ?? t('review.pauseFailed'));
    }
  }

  return (
    <>
      <Text style={styles.kicker}>{t('review.kicker')}{revue.realisations.length > 1 ? ` · ${index + 1}/${revue.realisations.length}` : ''}</Text>
      <Text style={styles.goal} numberOfLines={2}>{r.title}</Text>

      {question === 1 && (
        <>
          <Text style={styles.title}>{t('review.progressTitle')}</Text>
          <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
            {r.tachesTerminees.length > 0 ? (
              r.tachesTerminees.map(task => (
                <View key={task.taskId} style={styles.doneRow}>
                  <Text style={styles.doneIcon}>✓</Text>
                  <Text style={styles.doneText}>{task.content}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.empty}>{t('review.noneDone')}</Text>
            )}
            <View style={styles.noteRow}>
              <TouchableOpacity style={[styles.mic, listening && styles.micOn]} onPress={listening ? stop : start} accessibilityLabel={t('review.dictate')}>
                <Text style={styles.micIcon}>{listening ? '⏹' : '🎙'}</Text>
              </TouchableOpacity>
              <TextInput
                ref={noteRef}
                style={styles.input}
                value={listening ? transcript : note}
                onChangeText={setNote}
                editable={!listening}
                placeholder={t('review.notePlaceholder')}
                placeholderTextColor="#666"
                multiline
              />
            </View>
          </ScrollView>
          <TouchableOpacity style={styles.btn} onPress={() => { if (note.trim()) answer({ note: note.trim() }); setQuestion(2); }}>
            <Text style={styles.btnText}>{t('ritual.next')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setQuestion(2)}><Text style={styles.skip}>{t('common.skip')}</Text></TouchableOpacity>
        </>
      )}

      {question === 2 && (
        <>
          <Text style={styles.title}>{t('review.stillPriority')}</Text>
          <View style={styles.flex}>
            <TouchableOpacity style={styles.choice} onPress={() => { answer({ toujoursPriorite: true }); afterQ2(); }}>
              <Text style={styles.choiceText}>{t('common.yes')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.choice} onPress={() => { answer({ toujoursPriorite: true }); openClarifier('preciser'); nextRealisation(); }}>
              <Text style={styles.choiceText}>{t('review.modify')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.choice} onPress={pause}>
              <Text style={styles.choiceText}>{t('review.pause')}</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={afterQ2}><Text style={styles.skip}>{t('common.skip')}</Text></TouchableOpacity>
        </>
      )}

      {question === 3 && (
        <>
          <Text style={styles.title}>{t('review.obstacleTitle')}</Text>
          <Text style={styles.obstacle}>{t('review.obstacle', { obstacle: r.mainObstacle })}</Text>
          <View style={styles.flex}>
            <TouchableOpacity style={styles.choice} onPress={() => { answer({ obstacleConfirme: true }); nextRealisation(); }}>
              <Text style={styles.choiceText}>{t('common.yes')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.choice} onPress={() => { answer({ obstacleConfirme: false }); openClarifier('obstacle'); nextRealisation(); }}>
              <Text style={styles.choiceText}>{t('review.changed')}</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={nextRealisation}><Text style={styles.skip}>{t('common.skip')}</Text></TouchableOpacity>
        </>
      )}

      <TouchableOpacity onPress={onSkip}><Text style={styles.skipAll}>{t('review.skipAll')}</Text></TouchableOpacity>
    </>
  );
}

const styles = StyleSheet.create({
  flex:    { flex: 1 },
  kicker:  { color: '#c4b5fd', fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 },
  goal:    { color: '#aaa', fontSize: 15, marginBottom: 16, lineHeight: 21 },
  title:   { fontSize: 24, fontWeight: '700', color: '#fff', marginBottom: 16, lineHeight: 30 },
  obstacle: { color: '#fbbf24', fontSize: 17, lineHeight: 24, marginBottom: 20 },
  doneRow: { flexDirection: 'row', gap: 10, backgroundColor: '#16213e', borderRadius: 12, padding: 14, marginBottom: 8 },
  doneIcon: { color: '#4ade80', fontSize: 16, fontWeight: '800' },
  doneText: { color: '#fff', fontSize: 15, flex: 1, lineHeight: 21 },
  empty:   { color: '#888', fontSize: 15, lineHeight: 22, marginBottom: 12 },
  noteRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 12 },
  mic: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: '#16213e',
    borderWidth: 2, borderColor: '#6c63ff', alignItems: 'center', justifyContent: 'center',
  },
  micOn:   { backgroundColor: '#6c63ff', borderColor: '#fff' },
  micIcon: { fontSize: 22 },
  input: {
    flex: 1, backgroundColor: '#16213e', color: '#fff', fontSize: 16, padding: 14, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e', minHeight: 48, maxHeight: 120,
  },
  choice: {
    backgroundColor: '#16213e', borderRadius: 12, paddingVertical: 16, paddingHorizontal: 18,
    marginBottom: 10, borderWidth: 1, borderColor: '#2d2d4e',
  },
  choiceText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  btn:     { backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 8 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  skip:    { color: '#888', fontSize: 15, textAlign: 'center', paddingVertical: 10 },
  skipAll: { color: '#555', fontSize: 13, textAlign: 'center', paddingVertical: 6 },
});
