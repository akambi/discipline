import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchProfils, fetchTasks, Profil } from '../lib/api';
import { usePremium } from '../lib/premium';
import { displayNameOf } from '../lib/profils';
import i18n from '../i18n';
import { useTranslation } from 'react-i18next';

// Réalisation marquée « Accomplie » (1.5.0, spec §4 bis d) : célébration,
// puis proposition d'en définir une nouvelle.

function dureeDepuis(iso?: string) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return null;
  const jours = Math.max(1, Math.round((Date.now() - t) / 86400e3));
  if (jours < 60) return i18n.t('achieved.days', { count: jours });
  return i18n.t('achieved.months', { count: Math.round(jours / 30) });
}

export default function AccomplieScreen() {
  const { profilId } = useLocalSearchParams<{ profilId: string }>();
  const { isPremium, openPaywall } = usePremium();
  const [profil, setProfil] = useState<Profil | null>(null);
  const [taches, setTaches] = useState<number | null>(null);
  const { t } = useTranslation();

  useEffect(() => {
    fetchProfils().then(r => setProfil(r.profils.find(p => p.profilId === profilId) ?? null)).catch(() => {});
    fetchTasks({ statut: 'complete', limit: 100 })
      .then(r => setTaches(r.tasks.filter(t => t.profilLie === profilId).length))
      .catch(() => {});
  }, [profilId]);

  function next() {
    router.back();
    setTimeout(() => {
      if (isPremium) router.push({ pathname: '/clarifier', params: { mode: 'nouvelle', from: 'accomplie' } });
      else openPaywall('locked_feature');
    }, 300);
  }

  const duree = dureeDepuis(profil?.createdAt);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.emoji}>🏆</Text>
        <Text style={styles.title}>{t('achieved.title')}</Text>
        {profil && <Text style={styles.goal}>{displayNameOf(profil)}</Text>}
        <View style={styles.stats}>
          {duree && <Text style={styles.stat}>{t('achieved.in', { duration: duree })}</Text>}
          {taches !== null && taches > 0 && <Text style={styles.stat}>{t('achieved.tasks', { count: taches })}</Text>}
        </View>
        <Text style={styles.body}>{t('achieved.body')}</Text>
      </View>
      <View style={styles.footer}>
        <TouchableOpacity style={styles.btn} onPress={next}>
          <Text style={styles.btnText}>{t('achieved.next')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()}><Text style={styles.later}>{t('common.later')}</Text></TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  content:   { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32 },
  emoji:     { fontSize: 72, marginBottom: 16 },
  title:     { color: '#fff', fontSize: 28, fontWeight: '800', textAlign: 'center', marginBottom: 12 },
  goal:      { color: '#c4b5fd', fontSize: 18, textAlign: 'center', lineHeight: 26, marginBottom: 20 },
  stats:     { gap: 6, marginBottom: 20, alignItems: 'center' },
  stat:      { color: '#4ade80', fontSize: 16, fontWeight: '600' },
  body:      { color: '#aaa', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  footer:    { padding: 24 },
  btn:       { backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 18, alignItems: 'center' },
  btnText:   { color: '#fff', fontSize: 17, fontWeight: '700' },
  later:     { color: '#888', fontSize: 15, textAlign: 'center', paddingVertical: 14 },
});
