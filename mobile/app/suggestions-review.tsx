import { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchSuggestions, fetchProfils, Suggestion } from '../lib/api';
import SuggestionsChecklist from '../components/SuggestionsChecklist';
import { displayNameOf } from '../lib/profils';
import { useTranslation } from 'react-i18next';

export default function SuggestionsReviewScreen() {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [profilNoms,  setProfilNoms]  = useState<Record<string, string>>({});
  const [loading,     setLoading]     = useState(true);
  const { t } = useTranslation();

  useFocusEffect(useCallback(() => {
    Promise.all([fetchSuggestions(), fetchProfils()])
      .then(([sRes, pRes]) => {
        setSuggestions(sRes.suggestions);
        setProfilNoms(Object.fromEntries(
          pRes.profils.map(p => [p.profilId, displayNameOf(p)])
        ));
      })
      .catch((e: any) => Alert.alert(t('common.error'), e.message))
      .finally(() => setLoading(false));
  }, []));

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t('suggestions.title')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />
      ) : suggestions.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t('suggestions.empty')}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <SuggestionsChecklist
            suggestions={suggestions}
            profilNoms={profilNoms}
            onDone={() => router.back()}
          />
        </ScrollView>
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
  header:     { fontSize: 20, fontWeight: '700', color: '#fff', flex: 1 },
  closeBtn:   { fontSize: 22, color: '#666', paddingLeft: 16 },
  emptyBox:   { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  emptyText:  { color: '#666', fontSize: 15, textAlign: 'center' },
});
