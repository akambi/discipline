import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, fetchPremieresPriorites, logEvent, Signal } from '../../lib/api';
import { usePremium } from '../../lib/premium';
import { setOnboardingStep } from '../../lib/onboarding';
import SignalCard from '../../components/SignalCard';
import { useTranslation } from 'react-i18next';

// Onboarding 1.5.0 — « Tes 3 premières priorités », calculées à partir de la
// réalisation clarifiée : le moment où l'utilisateur voit l'utilité de l'app.
// Puis le paywall (non premium), puis la capture des premières tâches.

export default function PremieresPrioritesScreen() {
  const { profilId } = useLocalSearchParams<{ profilId: string }>();
  const { isPremium, openPaywall, markPaywallShown } = usePremium();
  const [loading, setLoading] = useState(true);
  const [signaux, setSignaux] = useState<Signal[]>([]);
  const [error,   setError]   = useState<string | null>(null);
  const paywallOpened = useRef(false);
  const { t } = useTranslation();

  function load() {
    setLoading(true);
    setError(null);
    fetchPremieresPriorites(profilId)
      .then(res => {
        setSignaux(res.signaux);
        logEvent('first_priorities_viewed', { count: res.signaux.length });
      })
      .catch((e: any) => setError(e instanceof ApiError ? e.message : t('onboarding.priorities.offline')))
      .finally(() => setLoading(false));
  }

  useEffect(load, [profilId]);

  function goCapture() {
    setOnboardingStep('capture');
    router.replace('/(onboarding)/capture');
  }

  function finishWithoutCapture() {
    // Pas de Premium : la capture est verrouillée, l'onboarding s'arrête ici.
    setOnboardingStep('termine');
    logEvent('onboarding_completed', { step: 3 });
    router.replace('/(tabs)/priorities');
  }

  // Retour du paywall : abonné ou essai → capture des premières tâches ; sinon fin.
  useFocusEffect(useCallback(() => {
    if (!paywallOpened.current) return;
    paywallOpened.current = false;
    if (isPremium) goCapture(); else finishWithoutCapture();
  }, [isPremium]));

  function handleContinue() {
    if (isPremium) { goCapture(); return; }
    // Paywall à la même place logique qu'avant la 1.5.0 (après la première
    // réalisation), mais après les 3 premières priorités.
    paywallOpened.current = true;
    markPaywallShown();
    openPaywall('onboarding');
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('onboarding.priorities.title')}</Text>
        <Text style={styles.subtitle}>{t('onboarding.priorities.subtitle')}</Text>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color="#6c63ff" size="large" />
            <Text style={styles.loadingText}>{t('onboarding.priorities.loading')}</Text>
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity onPress={load}><Text style={styles.link}>{t('common.retry')}</Text></TouchableOpacity>
          </View>
        ) : (
          signaux.slice(0, 3).map((s, i) => <SignalCard key={s.taskId} signal={s} index={i} />)
        )}

        {!loading && signaux.length > 0 && (
          <Text style={styles.hint}>{t('onboarding.priorities.hint')}</Text>
        )}
      </ScrollView>
      <View style={styles.footer}>
        <TouchableOpacity style={[styles.btn, loading && styles.btnDisabled]} onPress={handleContinue} disabled={loading}>
          <Text style={styles.btnText}>{t('common.continue')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: '#1a1a2e' },
  content:     { flexGrow: 1, padding: 24 },
  title:       { fontSize: 26, fontWeight: '800', color: '#fff', marginTop: 12, marginBottom: 8 },
  subtitle:    { fontSize: 15, color: '#aaa', lineHeight: 22, marginBottom: 20 },
  center:      { alignItems: 'center', paddingVertical: 48, gap: 12 },
  loadingText: { color: '#aaa', fontSize: 15 },
  errorText:   { color: '#fbbf24', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  link:        { color: '#a5a0ff', fontSize: 15, fontWeight: '600' },
  hint:        { color: '#777', fontSize: 13, lineHeight: 19, marginTop: 8 },
  footer:      { padding: 24, paddingTop: 0 },
  btn:         { backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 18, alignItems: 'center' },
  btnDisabled: { opacity: 0.4 },
  btnText:     { color: '#fff', fontSize: 17, fontWeight: '700' },
});
