import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchPrioritiesToday, confirmPriorities, markTaskComplete, Signal } from '../lib/api';
import { useTranslation } from 'react-i18next';
import { signalLabel } from '../components/SignalCard';

const SIGNAL_STYLES: Record<string, { bg: string; text: string }> = {
  critique:    { bg: '#450a0a', text: '#f87171' },
  important:   { bg: '#1c1917', text: '#fb923c' },
  opportunite: { bg: '#0f2c1f', text: '#4ade80' },
};

export default function ConfirmationScreen() {
  const [signaux,   setSignaux]   = useState<Signal[]>([]);
  const [checked,   setChecked]   = useState<Record<string, boolean>>({});
  const [loading,   setLoading]   = useState(true);
  const [answering, setAnswering] = useState(false);
  const [result,    setResult]    = useState<{ total: number; completes: number } | null>(null);
  const { t } = useTranslation();

  useFocusEffect(useCallback(() => {
    fetchPrioritiesToday()
      .then(res => {
        setSignaux(res.signaux);
        const initial: Record<string, boolean> = {};
        for (const s of res.signaux) initial[s.taskId] = true;
        setChecked(initial);
      })
      .catch((e: any) => Alert.alert(t('common.error'), e.message))
      .finally(() => setLoading(false));
  }, []));

  function toggle(taskId: string) {
    setChecked(prev => ({ ...prev, [taskId]: !prev[taskId] }));
  }

  async function handleValider() {
    setAnswering(true);
    try {
      const completedTaskIds = signaux.map(s => s.taskId).filter(id => checked[id]);
      await Promise.all(completedTaskIds.map(id => markTaskComplete(id, 'complete')));
      await confirmPriorities(signaux.length, completedTaskIds.length);
      setResult({ total: signaux.length, completes: completedTaskIds.length });
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setAnswering(false);
    }
  }

  function renderSignal(signal: Signal, index: number) {
    const style = SIGNAL_STYLES[signal.signal] ?? SIGNAL_STYLES.opportunite;
    const isChecked = !!checked[signal.taskId];
    return (
      <TouchableOpacity
        key={signal.taskId}
        style={[styles.card, { backgroundColor: style.bg }]}
        onPress={() => toggle(signal.taskId)}
        activeOpacity={0.8}
      >
        <View style={styles.cardHeader}>
          <Text style={[styles.rank, { color: style.text }]}>#{index + 1}</Text>
          <Text style={[styles.signalLabel, { color: style.text }]}>{signalLabel(signal.signal)}</Text>
          <View style={styles.checkboxSpacer} />
          <View style={[styles.checkbox, isChecked && styles.checkboxChecked]}>
            {isChecked && <Text style={styles.checkboxIcon}>✓</Text>}
          </View>
        </View>
        <Text style={styles.content}>{signal.content}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t('checkin.confirmTitle')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />
      ) : result !== null ? (
        <View style={styles.doneBox}>
          <Text style={styles.doneIcon}>{result.completes === result.total ? '🙌' : '💪'}</Text>
          <Text style={styles.doneText}>
            {result.completes === result.total ? t('checkin.allDone') : t('checkin.someDone')}
          </Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>{t('common.close')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            {signaux.map((s, i) => renderSignal(s, i))}
          </ScrollView>
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.doneBtn]}
              onPress={handleValider}
              disabled={answering}
            >
              {answering
                ? <ActivityIndicator size="small" color="#0f2c1f" />
                : <Text style={styles.doneBtnText}>{t('checkin.validate')}</Text>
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
  checkboxSpacer: { flex: 1 },
  checkbox: {
    width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: '#ffffff40',
    alignItems: 'center', justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: '#4ade80', borderColor: '#4ade80' },
  checkboxIcon:    { color: '#0f2c1f', fontSize: 16, fontWeight: '800' },
  content:     { color: '#fff', fontSize: 17, lineHeight: 24 },
  actions: {
    flexDirection: 'row', gap: 12, padding: 16,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  actionBtn: { flex: 1, borderRadius: 14, padding: 18, alignItems: 'center' },
  doneBtn:    { backgroundColor: '#4ade80' },
  doneBtnText: { color: '#0f2c1f', fontSize: 16, fontWeight: '700' },
  doneBox:    { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  doneIcon:   { fontSize: 64, marginBottom: 16 },
  doneText:   { fontSize: 20, fontWeight: '700', color: '#fff', marginBottom: 24 },
  backBtn:    { backgroundColor: '#6c63ff', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  backBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
