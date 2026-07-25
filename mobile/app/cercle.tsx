import { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchCercleEvents, markCercleVu, CercleEvent } from '../lib/api';

const TYPE_ICONS: Record<string, string> = {
  victoire:    '🏆',
  progression: '📈',
  recit:       '✦',
};

// Pas de date exacte affichée pour rester anonyme sur le rythme individuel —
// seulement une distance relative ("il y a 3 jours").
function formatRelative(dateIso: string): string {
  const diffMs   = Date.now() - new Date(dateIso).getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "aujourd'hui";
  if (diffDays === 1) return 'il y a 1 jour';
  if (diffDays < 30)  return `il y a ${diffDays} jours`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths === 1) return 'il y a 1 mois';
  return `il y a ${diffMonths} mois`;
}

export default function CercleScreen() {
  const [events,  setEvents]  = useState<CercleEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    try {
      const res = await fetchCercleEvents();
      setEvents(res.events);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useFocusEffect(useCallback(() => {
    load();
    markCercleVu().catch(() => {});
  }, []));

  function renderEvent(event: CercleEvent) {
    return (
      <View key={event.eventId} style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.icon}>{TYPE_ICONS[event.type] ?? '✦'}</Text>
          <Text style={styles.date}>{formatRelative(event.datePublication)}</Text>
        </View>
        <Text style={styles.titre}>{event.titre}</Text>
        <Text style={styles.contenu}>{event.contenu}</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>Mon Cercle</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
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
          {events.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>◎</Text>
              <Text style={styles.emptyText}>Ton cercle n'a pas encore de nouvelles à partager</Text>
            </View>
          ) : (
            events.map(renderEvent)
          )}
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
  header:     { fontSize: 22, fontWeight: '700', color: '#fff', flex: 1 },
  closeBtn:   { fontSize: 22, color: '#666', paddingLeft: 16 },
  card: {
    borderRadius: 16, padding: 18, marginBottom: 14,
    backgroundColor: '#16213e', borderWidth: 1, borderColor: '#2d2d4e',
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  icon:       { fontSize: 20 },
  date:       { color: '#666', fontSize: 13, marginLeft: 'auto' },
  titre:      { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 6 },
  contenu:    { color: '#ccc', fontSize: 15, lineHeight: 22 },
  emptyBox:   { alignItems: 'center', marginTop: 60, paddingHorizontal: 32 },
  emptyIcon:  { fontSize: 48, color: '#6c63ff', marginBottom: 16 },
  emptyText:  { color: '#666', fontSize: 15, textAlign: 'center', lineHeight: 22 },
});
