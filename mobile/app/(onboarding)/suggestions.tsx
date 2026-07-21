import { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import SuggestionsChecklist from '../../components/SuggestionsChecklist';
import { Suggestion } from '../../lib/api';

export default function OnboardingSuggestionsScreen() {
  const { suggestions: raw } = useLocalSearchParams<{ suggestions?: string }>();

  const suggestions = useMemo<Suggestion[]>(() => {
    try { return raw ? JSON.parse(raw) : []; } catch { return []; }
  }, [raw]);

  function finish() {
    router.replace('/(tabs)/');
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.emoji}>✅</Text>
        <Text style={styles.title}>Quelques idées pour démarrer</Text>
        <Text style={styles.subtitle}>
          Coche celles que tu veux ajouter à tes tâches — tu pourras toujours en ajouter d'autres plus tard.
        </Text>

        <SuggestionsChecklist suggestions={suggestions} onDone={finish} />

        <TouchableOpacity style={styles.skipBtn} onPress={finish}>
          <Text style={styles.skipBtnText}>Passer</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  content:   { flexGrow: 1, paddingHorizontal: 32, paddingVertical: 48 },
  emoji:     { fontSize: 48, textAlign: 'center', marginBottom: 16 },
  title:     { fontSize: 24, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 12, lineHeight: 32 },
  subtitle:  { fontSize: 14, color: '#aaa', textAlign: 'center', marginBottom: 32, lineHeight: 20 },
  skipBtn:     { paddingVertical: 12, alignItems: 'center', marginTop: 12 },
  skipBtnText: { color: '#888', fontSize: 15 },
});
