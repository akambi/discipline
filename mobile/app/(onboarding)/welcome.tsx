import { useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { logEvent } from '../../lib/api';
import { markOnboardingResumeDone, setOnboardingStep } from '../../lib/onboarding';
import { useTranslation } from 'react-i18next';

// Onboarding 1.5.0 — écran 1 : la promesse en une phrase (spec §1).

export default function PromesseScreen() {
  const { t } = useTranslation();
  useEffect(() => {
    markOnboardingResumeDone();
    logEvent('onboarding_started', { step: 1 });
  }, []);

  function handleStart() {
    setOnboardingStep('entretien');
    router.replace({ pathname: '/clarifier', params: { mode: 'onboarding', from: 'onboarding' } });
  }

  function handleLater() {
    // L'onboarding reprendra ici au prochain lancement.
    router.replace('/(tabs)');
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.signal}>●</Text>
        <Text style={styles.title}>{t('onboarding.promise.title')}</Text>
        <Text style={styles.subtitle}>{t('onboarding.promise.subtitle')}</Text>
      </View>
      <View style={styles.footer}>
        <TouchableOpacity style={styles.btn} onPress={handleStart}>
          <Text style={styles.btnText}>{t('onboarding.promise.start')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.later} onPress={handleLater}>
          <Text style={styles.laterText}>{t('common.later')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  content:   { flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
  signal:    { color: '#E84034', fontSize: 44, marginBottom: 24 },
  title:     { fontSize: 28, fontWeight: '800', color: '#fff', lineHeight: 38, marginBottom: 20 },
  subtitle:  { fontSize: 17, color: '#c4b5fd', lineHeight: 24 },
  footer:    { paddingHorizontal: 32, paddingBottom: 24 },
  btn:       { backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 18, alignItems: 'center' },
  btnText:   { color: '#fff', fontSize: 17, fontWeight: '700' },
  later:     { paddingVertical: 14, alignItems: 'center' },
  laterText: { color: '#888', fontSize: 15 },
});
