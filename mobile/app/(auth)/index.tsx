import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { requestMagicLink } from '../../lib/api';

export default function AuthEmailScreen() {
  const [email,   setEmail]   = useState('');
  const [loading, setLoading] = useState(false);
  const [sent,    setSent]    = useState(false);

  async function handleSend() {
    if (!email.trim()) return;
    setLoading(true);
    try {
      await requestMagicLink(email.trim().toLowerCase());
      setSent(true);
    } catch (e: any) {
      Alert.alert('Erreur', e.message ?? 'Impossible d\'envoyer le lien');
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <View style={styles.container}>
        <Text style={styles.emoji}>📬</Text>
        <Text style={styles.title}>Vérifie ta boîte mail</Text>
        <Text style={styles.subtitle}>
          Un lien de connexion a été envoyé à{'\n'}
          <Text style={styles.highlight}>{email}</Text>
        </Text>
        <TouchableOpacity style={styles.linkBtn} onPress={() => setSent(false)}>
          <Text style={styles.linkBtnText}>Changer d'adresse</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Text style={styles.emoji}>🎯</Text>
      <Text style={styles.title}>Pilotage</Text>
      <Text style={styles.subtitle}>Entre ton adresse email pour recevoir un lien de connexion</Text>

      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        placeholder="ton@email.com"
        placeholderTextColor="#666"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="send"
        onSubmitEditing={handleSend}
      />

      <TouchableOpacity
        style={[styles.btn, !email.trim() && styles.btnDisabled]}
        onPress={handleSend}
        disabled={!email.trim() || loading}
      >
        {loading
          ? <ActivityIndicator color="#fff" />
          : <Text style={styles.btnText}>Recevoir le lien</Text>
        }
      </TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1, backgroundColor: '#1a1a2e',
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emoji:     { fontSize: 56, marginBottom: 16 },
  title:     { fontSize: 32, fontWeight: '700', color: '#fff', marginBottom: 8 },
  subtitle:  { fontSize: 16, color: '#aaa', textAlign: 'center', marginBottom: 40, lineHeight: 24 },
  highlight: { color: '#6c63ff', fontWeight: '600' },
  input: {
    width: '100%', backgroundColor: '#16213e',
    color: '#fff', fontSize: 18, padding: 16,
    borderRadius: 12, marginBottom: 16,
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  btn: {
    width: '100%', backgroundColor: '#6c63ff',
    padding: 18, borderRadius: 12, alignItems: 'center',
  },
  btnDisabled: { opacity: 0.4 },
  btnText:     { color: '#fff', fontSize: 18, fontWeight: '700' },
  linkBtn:     { marginTop: 24 },
  linkBtnText: { color: '#6c63ff', fontSize: 16 },
});
