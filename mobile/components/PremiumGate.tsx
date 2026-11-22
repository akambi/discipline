import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePremium } from '../lib/premium';

const FEATURES = {
  capture: {
    icon: '🎙️',
    title: 'La capture est réservée à Premium',
    text: 'Dicte ou écris tes tâches : RedSignal les classe et les relie à tes réalisations.',
  },
  priorities: {
    icon: '🔥',
    title: 'Tes priorités du jour sont réservées à Premium',
    text: 'Chaque soir, RedSignal choisit les 3 tâches qui font vraiment avancer tes réalisations.',
  },
  rituel: {
    icon: '🌙',
    title: 'Le rituel de fin de journée est réservé à Premium',
    text: 'Deux minutes chaque soir : bilan de ta journée, tout ce que tu as en tête, et tes 3 priorités de demain.',
  },
} as const;

/**
 * Affiche l'écran tant que l'utilisateur est premium ; sinon un écran
 * « Fonction Premium » avec accès au paywall (jamais d'impasse : les autres
 * onglets restent accessibles).
 */
export default function PremiumGate({ feature, children, onClose }: {
  feature: keyof typeof FEATURES;
  children: React.ReactNode;
  /** Écran plein écran (rituel) : bouton pour revenir à l'app. */
  onClose?: () => void;
}) {
  const { isPremium, ready, openPaywall } = usePremium();

  if (isPremium) return <>{children}</>;

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#6c63ff" />
      </View>
    );
  }

  const f = FEATURES[feature];
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.box}>
        <Text style={styles.icon}>{f.icon}</Text>
        <Text style={styles.title}>{f.title}</Text>
        <Text style={styles.text}>{f.text}</Text>
        <TouchableOpacity style={styles.btn} onPress={() => openPaywall('locked_feature')}>
          <Text style={styles.btnText}>Découvrir Premium</Text>
        </TouchableOpacity>
        {onClose ? (
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeText}>Plus tard</Text>
          </TouchableOpacity>
        ) : (
          <Text style={styles.hint}>Tes tâches et tes réglages restent accessibles dans les autres onglets.</Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  center:    { flex: 1, backgroundColor: '#1a1a2e', alignItems: 'center', justifyContent: 'center' },
  box:       { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  icon:      { fontSize: 56, marginBottom: 16 },
  title:     { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center', marginBottom: 12 },
  text:      { color: '#aaa', fontSize: 16, textAlign: 'center', lineHeight: 23, marginBottom: 28 },
  btn:       { backgroundColor: '#6c63ff', borderRadius: 14, paddingVertical: 16, paddingHorizontal: 24, alignSelf: 'stretch', alignItems: 'center' },
  btnText:   { color: '#fff', fontSize: 17, fontWeight: '700' },
  hint:      { color: '#666', fontSize: 13, textAlign: 'center', marginTop: 16 },
  closeBtn:  { marginTop: 16, padding: 8 },
  closeText: { color: '#888', fontSize: 15 },
});
