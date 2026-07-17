import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchPrioritiesToday, confirmPriorities, Signal } from '../lib/api';

const SIGNAL_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  critique:    { bg: '#450a0a', text: '#f87171', label: '🔴 Critique' },
  important:   { bg: '#1c1917', text: '#fb923c', label: '🟠 Important' },
  opportunite: { bg: '#0f2c1f', text: '#4ade80', label: '🟢 Opportunité' },
};

export default function ConfirmationScreen() {
  const [signaux,   setSignaux]   = useState<Signal[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [answering, setAnswering] = useState(false);
  const [answered,  setAnswered]  = useState<boolean | null>(null);

  useFocusEffect(useCallback(() => {
    fetchPrioritiesToday()
      .then(res => setSignaux(res.signaux))
      .catch((e: any) => Alert.alert('Erreur', e.message))
      .finally(() => setLoading(false));
  }, []));

  async function handleAnswer(complete: boolean) {
    setAnswering(true);
    try {
      await confirmPriorities(complete);
      setAnswered(complete);
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setAnswering(false);
    }
  }

  function renderSignal(signal: Signal, index: number) {
    const style = SIGNAL_STYLES[signal.signal] ?? SIGNAL_STYLES.opportunite;
    return (
      <View key={signal.taskId} style={[styles.card, { backgroundColor: style.bg }]}>
        <View style={styles.cardHeader}>
          <Text style={[styles.rank, { color: style.text }]}>#{index + 1}</Text>
          <Text style={[styles.signalLabel, { color: style.text }]}>{style.label}</Text>
        </View>
        <Text style={styles.content}>{signal.content}</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>As-tu fait tes 3 priorités ?</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />
      ) : answered !== null ? (
        <View style={styles.doneBox}>
          <Text style={styles.doneIcon}>{answered ? '🙌' : '💪'}</Text>
          <Text style={styles.doneText}>{answered ? 'Bravo, à demain !' : 'Note prise, à demain !'}</Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>Fermer</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            {signaux.map((s, i) => renderSignal(s, i))}
          </ScrollView>
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.notYetBtn]}
              onPress={() => handleAnswer(false)}
              disabled={answering}
            >
              <Text style={styles.notYetText}>Pas encore</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.doneBtn]}
              onPress={() => handleAnswer(true)}
              disabled={answering}
            >
              {answering
                ? <ActivityIndicator size="small" color="#0f2c1f" />
                : <Text style={styles.doneBtnText}>J'ai terminé</Text>
              }
            </TouchableOpacity>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:  { flex: 1, backgroundColor: '#1a1a2e' },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
  },
  header:     { fontSize: 22, fontWeight: '700', color: '#fff', flex: 1 },
  closeBtn:   { fontSize: 22, color: '#666', paddingLeft: 16 },
  card: {
    borderRadius: 16, padding: 18, marginBottom: 14,
    borderWidth: 1, borderColor: '#ffffff15',
  },
  cardHeader:  { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  rank:        { fontSize: 20, fontWeight: '800' },
  signalLabel: { fontSize: 13, fontWeight: '700' },
  content:     { color: '#fff', fontSize: 17, lineHeight: 24 },
  actions: {
    flexDirection: 'row', gap: 12, padding: 16,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  actionBtn: { flex: 1, borderRadius: 14, padding: 18, alignItems: 'center' },
  notYetBtn: { backgroundColor: '#16213e', borderWidth: 1, borderColor: '#2d2d4e' },
  notYetText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  doneBtn:    { backgroundColor: '#4ade80' },
  doneBtnText: { color: '#0f2c1f', fontSize: 16, fontWeight: '700' },
  doneBox:    { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  doneIcon:   { fontSize: 64, marginBottom: 16 },
  doneText:   { fontSize: 20, fontWeight: '700', color: '#fff', marginBottom: 24 },
  backBtn:    { backgroundColor: '#6c63ff', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  backBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
