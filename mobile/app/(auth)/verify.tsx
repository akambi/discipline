import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { verifyMagicLink } from '../../lib/api';
import { useAuth } from '../../lib/auth';

export default function VerifyScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('Lien invalide — token manquant');
      return;
    }
    verifyMagicLink(token)
      .then(async data => {
        await signIn({
          token:    data.token,
          userId:   data.userId,
          email:    data.email,
          prenom:   data.prenom,
          timezone: data.timezone,
        });
        router.replace(data.isNew ? '/(onboarding)/welcome' : '/(tabs)/');
      })
      .catch(e => setError(e.message ?? 'Lien invalide ou expiré'));
  }, [token]);

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.emoji}>❌</Text>
        <Text style={styles.title}>Lien invalide</Text>
        <Text style={styles.subtitle}>{error}</Text>
        <TouchableOpacity style={styles.btn} onPress={() => router.replace('/(auth)/')}>
          <Text style={styles.btnText}>Demander un nouveau lien</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#6c63ff" />
      <Text style={styles.msg}>Connexion en cours…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1, backgroundColor: '#1a1a2e',
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emoji:    { fontSize: 56, marginBottom: 16 },
  title:    { fontSize: 28, fontWeight: '700', color: '#fff', marginBottom: 8 },
  subtitle: { fontSize: 16, color: '#f87171', textAlign: 'center' },
  msg:      { color: '#aaa', marginTop: 20, fontSize: 16 },
  btn: {
    marginTop: 32, width: '100%', backgroundColor: '#6c63ff',
    padding: 18, borderRadius: 12, alignItems: 'center',
  },
  btnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
});
