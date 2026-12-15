import { useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { logEvent } from '../../lib/api';
import { setOnboardingStep } from '../../lib/onboarding';
import CaptureBurst from '../../components/CaptureBurst';
import PremiumGate from '../../components/PremiumGate';
import { useTranslation } from 'react-i18next';

// Onboarding 1.5.0 — dernière étape : capturer les tâches déjà en tête
// (même capture en rafale que le rituel). Réservée à Premium, comme la capture.

function finish(count: number) {
  setOnboardingStep('termine');
  logEvent('onboarding_completed', { step: 4, count });
  router.replace('/(tabs)/priorities');
}

export default function OnboardingCaptureScreen() {
  const captured = useRef(0);
  const { t } = useTranslation();
  return (
    <SafeAreaView style={styles.container}>
      <PremiumGate feature="capture" onClose={() => finish(0)}>
        <View style={styles.body}>
          <CaptureBurst
            title={t('onboarding.capture.title')}
            subtitle={t('onboarding.capture.subtitle')}
            sectionLabel={t('onboarding.capture.section')}
            doneLabel={t('onboarding.capture.done')}
            skipLabel={t('common.later')}
            onCapturedChange={n => { captured.current = n; }}
            onNext={() => finish(captured.current)}
            onSkip={() => finish(captured.current)}
          />
        </View>
      </PremiumGate>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  body:      { flex: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
});
