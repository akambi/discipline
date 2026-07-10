import { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { registerPushToken } from '../../lib/api';

export default function SettingsScreen() {
  const { user, signOut } = useAuth();
  const [notifEnabled,  setNotifEnabled]  = useState(false);
  const [notifLoading,  setNotifLoading]  = useState(false);

  useEffect(() => {
    Notifications.getPermissionsAsync().then(({ status }) => {
      setNotifEnabled(status === 'granted');
    });
  }, []);

  async function toggleNotifications(value: boolean) {
    setNotifLoading(true);
    try {
      if (value) {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(
            'Notifications désactivées',
            'Active les notifications dans Réglages > Pilotage.',
          );
          setNotifLoading(false);
          return;
        }
        const tokenData = await Notifications.getExpoPushTokenAsync();
        await registerPushToken(tokenData.data, user?.timezone ?? 'America/Montreal');
        setNotifEnabled(true);
      } else {
        setNotifEnabled(false);
      }
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setNotifLoading(false);
    }
  }

  async function handleSignOut() {
    Alert.alert('Déconnexion', 'Confirmer la déconnexion ?', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Déconnecter',
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/(auth)/');
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.header}>Réglages</Text>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>

        {/* Profile */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Profil</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Email</Text>
            <Text style={styles.value}>{user?.email ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Prénom</Text>
            <Text style={styles.value}>{user?.prenom ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Fuseau horaire</Text>
            <Text style={styles.value}>{user?.timezone ?? '—'}</Text>
          </View>
        </View>

        {/* Notifications */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notifications</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Push activées</Text>
              <Text style={styles.hint}>Matin : 3 priorités — Soir : bilan</Text>
            </View>
            <Switch
              value={notifEnabled}
              onValueChange={toggleNotifications}
              disabled={notifLoading}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
            />
          </View>
        </View>

        {/* Info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Système</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Version</Text>
            <Text style={styles.value}>1.0.0</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>User ID</Text>
            <Text style={[styles.value, styles.mono]} numberOfLines={1} ellipsizeMode="middle">
              {user?.userId ?? '—'}
            </Text>
          </View>
        </View>

        {/* Sign out */}
        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut}>
          <Text style={styles.signOutText}>Déconnexion</Text>
        </TouchableOpacity>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#1a1a2e' },
  header:       { fontSize: 26, fontWeight: '700', color: '#fff', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  section: {
    backgroundColor: '#16213e', borderRadius: 14,
    marginBottom: 16, overflow: 'hidden',
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  sectionTitle: {
    color: '#6c63ff', fontSize: 13, fontWeight: '700', letterSpacing: 1,
    paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  label:       { color: '#aaa', fontSize: 16, flex: 1 },
  value:       { color: '#fff', fontSize: 16, flexShrink: 1, textAlign: 'right', marginLeft: 8 },
  mono:        { fontVariant: ['tabular-nums'], fontSize: 12, color: '#555' },
  hint:        { color: '#555', fontSize: 12, marginTop: 2 },
  signOutBtn: {
    backgroundColor: '#7f1d1d', borderRadius: 14, padding: 18,
    alignItems: 'center', marginTop: 8,
  },
  signOutText: { color: '#f87171', fontSize: 17, fontWeight: '700' },
});
