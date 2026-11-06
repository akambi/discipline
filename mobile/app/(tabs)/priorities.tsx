import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  fetchPrioritiesToday, recalculatePriorities, fetchSuggestions, fetchProfils, fetchCercleEvents,
  Signal, Suggestion,
} from '../../lib/api';
import { ProfilBadge, useProfilNames } from '../../lib/profils';
import PremiumGate from '../../components/PremiumGate';

const SIGNAL_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  critique:    { bg: '#450a0a', text: '#f87171', label: '🔴 Critique' },
  important:   { bg: '#1c1917', text: '#fb923c', label: '🟠 Important' },
  opportunite: { bg: '#0f2c1f', text: '#4ade80', label: '🟢 Opportunité' },
};

// `date` is a "YYYY-MM-DD" string with no time component. Parsing it with
// `new Date(date)` treats it as UTC midnight, which JS then renders in the
// device's local timezone — a day early in any negative-offset timezone
// (e.g. Montreal). Building the Date from its parts uses the local
// constructor instead, so the calendar day never shifts.
function formatLocalDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('fr-CA', { weekday: 'long', month: 'long', day: 'numeric' });
}

function PrioritiesScreen() {
  const [signaux,       setSignaux]       = useState<Signal[]>([]);
  const [date,          setDate]          = useState('');
  const [empty,         setEmpty]         = useState(false);
  const [loading,       setLoading]       = useState(true);
  const [refreshing,    setRefreshing]    = useState(false);
  const { getProfilName, refreshProfilNames } = useProfilNames();
  const [recalculating, setRecalculating] = useState(false);
  const [pendingSuggestions, setPendingSuggestions] = useState<Suggestion[]>([]);
  const [cercleUnseen,       setCercleUnseen]       = useState(false);
  const [contrainteAConfirmer, setContrainteAConfirmer] = useState<{ profilId: string; nom: string }[]>([]);

  async function load() {
    try {
      const [prioRes, sugRes, profilRes, cercleRes] = await Promise.all([
        fetchPrioritiesToday(),
        fetchSuggestions().catch(() => ({ suggestions: [] as Suggestion[] })),
        fetchProfils().catch(() => ({ profils: [] as Awaited<ReturnType<typeof fetchProfils>>['profils'] })),
        fetchCercleEvents().catch(() => ({ events: [], hasUnseen: false })),
      ]);
      setSignaux(prioRes.signaux);
      setDate(prioRes.date);
      setEmpty(!!prioRes.empty || prioRes.signaux.length === 0);
      setPendingSuggestions(sugRes.suggestions);
      setContrainteAConfirmer(
        profilRes.profils
          .filter(p => p.besoinConfirmationContrainte)
          .map(p => ({ profilId: p.profilId, nom: p.nom ?? p.objectifEmotionnel ?? p.profilId }))
      );
      setCercleUnseen(cercleRes.hasUnseen);
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useFocusEffect(useCallback(() => { load(); refreshProfilNames(); }, [refreshProfilNames]));

  async function handleRecalculate() {
    setRecalculating(true);
    try {
      await recalculatePriorities();
      await load();
    } catch (e: any) {
      Alert.alert('Erreur recalcul', e.message);
    } finally {
      setRecalculating(false);
    }
  }

  function renderSignal(signal: Signal, index: number) {
    const style = SIGNAL_STYLES[signal.signal] ?? SIGNAL_STYLES.opportunite;
    return (
      <View key={signal.taskId} style={[styles.card, { backgroundColor: style.bg }]}>
        <View style={styles.cardHeader}>
          <Text style={[styles.rank, { color: style.text }]}>#{index + 1}</Text>
          <Text style={[styles.signalLabel, { color: style.text }]}>{style.label}</Text>
          <ProfilBadge profilId={signal.profilLie} style={styles.profilBadge} />
        </View>
        <Text style={styles.content}>{signal.content}</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.header}>Priorités du jour</Text>
          {date && <Text style={styles.date}>{formatLocalDate(date)}</Text>}
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity style={styles.cercleBtn} onPress={() => router.push('/cercle')}>
            <Text style={styles.cercleBtnText}>◎</Text>
            {cercleUnseen && <View style={styles.cercleBadge} />}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.recalcBtn, recalculating && styles.recalcBtnDisabled]}
            onPress={handleRecalculate}
            disabled={recalculating}
          >
            {recalculating
              ? <ActivityIndicator size="small" color="#6c63ff" />
              : <Text style={styles.recalcBtnText}>↻ Recalculer</Text>
            }
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor="#6c63ff" />
          }
        >
          {contrainteAConfirmer.map(({ profilId, nom }) => (
            <TouchableOpacity
              key={profilId}
              style={styles.contrainteBanner}
              onPress={() => router.push({ pathname: '/confirmer-contrainte', params: { profilId } })}
            >
              <Text style={styles.contrainteBannerText}>
                🤔 Ta situation a-t-elle changé pour {nom} ?
              </Text>
            </TouchableOpacity>
          ))}

          {[...new Set(pendingSuggestions.map(s => s.profilId))].map(profilId => (
            <TouchableOpacity
              key={profilId}
              style={styles.suggestionBanner}
              onPress={() => router.push('/suggestions-review')}
            >
              <Text style={styles.suggestionBannerText}>
                💡 De nouvelles idées de tâches sont disponibles pour {getProfilName(profilId) ?? 'une de tes réalisations'}
              </Text>
            </TouchableOpacity>
          ))}

          {empty ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>🌙</Text>
              <Text style={styles.emptyTitle}>Pas encore de signaux</Text>
              <Text style={styles.emptyText}>
                Le moteur génère tes 3 priorités chaque soir à 21h.{'\n'}
                Tu peux forcer le recalcul maintenant.
              </Text>
            </View>
          ) : (
            signaux.map((s, i) => renderSignal(s, i))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: '#1a1a2e' },
  headerRow: {
    flexDirection: 'row', alignItems: 'flex-start',
    justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
  },
  header:    { fontSize: 26, fontWeight: '700', color: '#fff' },
  date:      { fontSize: 13, color: '#666', marginTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  cercleBtn: {
    width: 40, height: 40, borderRadius: 10, backgroundColor: '#16213e',
    borderWidth: 1, borderColor: '#2d2d4e', alignItems: 'center', justifyContent: 'center',
  },
  cercleBtnText: { color: '#6c63ff', fontSize: 18 },
  cercleBadge: {
    position: 'absolute', top: 6, right: 6, width: 8, height: 8,
    borderRadius: 4, backgroundColor: '#ef4444',
  },
  recalcBtn: {
    backgroundColor: '#16213e', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 14,
    borderWidth: 1, borderColor: '#2d2d4e', minWidth: 100, alignItems: 'center',
  },
  recalcBtnDisabled: { opacity: 0.5 },
  recalcBtnText:     { color: '#6c63ff', fontSize: 13, fontWeight: '600' },
  suggestionBanner: {
    backgroundColor: '#2d2450', borderRadius: 12, padding: 14, marginBottom: 14,
    borderWidth: 1, borderColor: '#4c1d95',
  },
  suggestionBannerText: { color: '#c4b5fd', fontSize: 14, lineHeight: 20 },
  contrainteBanner: {
    backgroundColor: '#3a2a12', borderRadius: 12, padding: 14, marginBottom: 14,
    borderWidth: 1, borderColor: '#78350f',
  },
  contrainteBannerText: { color: '#fbbf24', fontSize: 14, lineHeight: 20 },
  card: {
    borderRadius: 16, padding: 18, marginBottom: 14,
    borderWidth: 1, borderColor: '#ffffff15',
  },
  cardHeader:   { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  rank:         { fontSize: 20, fontWeight: '800' },
  signalLabel:  { fontSize: 13, fontWeight: '700' },
  profilBadge: {
    marginLeft: 'auto', backgroundColor: '#4c1d95', color: '#c4b5fd',
    fontSize: 12, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10,
  },
  content:    { color: '#fff', fontSize: 17, lineHeight: 24, marginBottom: 8 },
  emptyBox: { alignItems: 'center', marginTop: 60, paddingHorizontal: 32 },
  emptyIcon:  { fontSize: 64, marginBottom: 16 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: '#fff', marginBottom: 12 },
  emptyText:  { color: '#666', fontSize: 15, textAlign: 'center', lineHeight: 22 },
});

// Capture IA, priorités du jour : réservées au premium (vérifié aussi côté serveur).
export default function PrioritiesScreenTab() {
  return (
    <PremiumGate feature="priorities">
      <PrioritiesScreen />
    </PremiumGate>
  );
}
