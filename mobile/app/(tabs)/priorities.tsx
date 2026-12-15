import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  fetchPrioritiesToday, recalculatePriorities, fetchSuggestions, fetchProfils, fetchCercleEvents,
  driftAction, markInvitationVue, Profil, profilStatus, Signal, Suggestion,
} from '../../lib/api';
import { displayNameOf, useProfilNames } from '../../lib/profils';
import PremiumGate from '../../components/PremiumGate';
import SignalCard from '../../components/SignalCard';
import { formatLocalDate } from '../../lib/labels';
import { useTranslation } from 'react-i18next';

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
  // 1.5.0 : une carte à la fois — décrochage d'abord, sinon invitation à préciser (une seule fois).
  const [drift,      setDrift]      = useState<Profil | null>(null);
  const [invitation, setInvitation] = useState<Profil | null>(null);
  const { t } = useTranslation();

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
          .map(p => ({ profilId: p.profilId, nom: displayNameOf(p) }))
      );
      setCercleUnseen(cercleRes.hasUnseen);
      const actives = profilRes.profils.filter(p => profilStatus(p) === 'active');
      const d = actives.find(p => p.driftCard) ?? null;
      setDrift(d);
      setInvitation(d ? null : actives.find(p => p.clarity === 'vague' && !p.invitationPreciserVueAt) ?? null);
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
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
      Alert.alert(t('priorities.recalcError'), e.message);
    } finally {
      setRecalculating(false);
    }
  }

  function openClarifier(mode: 'preciser' | 'obstacle', profilId: string) {
    router.push({ pathname: '/clarifier', params: { mode, profilId, from: 'priorites' } });
  }

  async function onDrift(p: Profil, action: 'continue' | 'modify' | 'pause') {
    setDrift(null);
    try {
      await driftAction(p.profilId, action);
    } catch {
      // La carte reviendra au prochain chargement.
    }
    if (action === 'continue') openClarifier('obstacle', p.profilId);
    else if (action === 'modify') openClarifier('preciser', p.profilId);
    else load();
  }

  function onInvitation(p: Profil, accept: boolean) {
    setInvitation(null);
    markInvitationVue(p.profilId);
    if (accept) openClarifier('preciser', p.profilId);
  }

  function renderSignal(signal: Signal, index: number) {
    return <SignalCard key={signal.taskId} signal={signal} index={index} />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.header}>{t('priorities.title')}</Text>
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
              : <Text style={styles.recalcBtnText}>{t('priorities.recalc')}</Text>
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
          {drift && (
            <View style={styles.card}>
              <Text style={styles.cardText}>
                {drift.driftCard?.joursSansAvancer
                  ? t('priorities.drift.stalledDays', { goal: displayNameOf(drift), count: drift.driftCard.joursSansAvancer })
                  : t('priorities.drift.stalled', { goal: displayNameOf(drift) })}
              </Text>
              <TouchableOpacity style={styles.cardBtn} onPress={() => onDrift(drift, 'continue')}>
                <Text style={styles.cardBtnText}>{t('priorities.drift.continue')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.cardBtn} onPress={() => onDrift(drift, 'modify')}>
                <Text style={styles.cardBtnText}>{t('priorities.drift.modify')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.cardBtn, styles.cardBtnLast]} onPress={() => onDrift(drift, 'pause')}>
                <Text style={styles.cardBtnMuted}>{t('priorities.drift.pause')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {invitation && (
            <View style={styles.card}>
              <Text style={styles.cardText}>{t('priorities.invitation', { goal: displayNameOf(invitation) })}</Text>
              <View style={styles.cardRow}>
                <TouchableOpacity style={styles.cardPrimary} onPress={() => onInvitation(invitation, true)}>
                  <Text style={styles.cardPrimaryText}>{t('priorities.clarify')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => onInvitation(invitation, false)}>
                  <Text style={styles.cardBtnMuted}>{t('common.later')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {contrainteAConfirmer.map(({ profilId, nom }) => (
            <TouchableOpacity
              key={profilId}
              style={styles.contrainteBanner}
              onPress={() => router.push({ pathname: '/confirmer-contrainte', params: { profilId } })}
            >
              <Text style={styles.contrainteBannerText}>{t('priorities.constraintBanner', { goal: nom })}</Text>
            </TouchableOpacity>
          ))}

          {[...new Set(pendingSuggestions.map(s => s.profilId))].map(profilId => (
            <TouchableOpacity
              key={profilId}
              style={styles.suggestionBanner}
              onPress={() => router.push('/suggestions-review')}
            >
              <Text style={styles.suggestionBannerText}>
                {t('priorities.suggestionsBanner', { goal: getProfilName(profilId) ?? t('priorities.oneOfYourGoals') })}
              </Text>
            </TouchableOpacity>
          ))}

          {empty ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>🌙</Text>
              <Text style={styles.emptyTitle}>{t('priorities.emptyTitle')}</Text>
              <Text style={styles.emptyText}>{t('priorities.emptyText')}</Text>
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
    backgroundColor: '#16213e', borderRadius: 14, padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: '#6c63ff',
  },
  cardText:    { color: '#fff', fontSize: 15, lineHeight: 22, marginBottom: 12 },
  cardBtn:     { paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#2d2d4e' },
  cardBtnLast: { paddingBottom: 2 },
  cardBtnText: { color: '#a5a0ff', fontSize: 15, fontWeight: '600' },
  cardBtnMuted: { color: '#888', fontSize: 15 },
  cardRow:     { flexDirection: 'row', alignItems: 'center', gap: 20 },
  cardPrimary: { backgroundColor: '#6c63ff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18 },
  cardPrimaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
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
