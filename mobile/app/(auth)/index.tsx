import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { router } from 'expo-router';
import { requestMagicLink, loginWithCode } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { suggestEmailFix } from '../../lib/emailTypo';
import { useTranslation } from 'react-i18next';
import { LanguageToggle } from '../../components/LanguageToggle';

export default function AuthEmailScreen() {
  const [email,   setEmail]   = useState('');
  const [loading, setLoading] = useState(false);
  const [sent,    setSent]    = useState(false);
  // Compte de démo (review Apple) : le serveur demande un code au lieu d'envoyer un email.
  const [codeMode, setCodeMode] = useState(false);
  const [code,     setCode]     = useState('');
  const { signIn } = useAuth();
  const { t } = useTranslation();

  function handleSend() {
    if (!email.trim() || loading) return;
    const suggestion = suggestEmailFix(email);
    if (!suggestion) {
      sendTo(email);
      return;
    }
    Alert.alert(
      t('auth.checkEmailTitle'),
      t('auth.didYouMean', { suggestion }),
      [
        { text: t('auth.keepAddress'), style: 'cancel', onPress: () => sendTo(email) },
        { text: t('auth.fixAddress'), onPress: () => { setEmail(suggestion); sendTo(suggestion); } },
      ],
    );
  }

  async function sendTo(address: string) {
    setLoading(true);
    try {
      const res = await requestMagicLink(address.trim().toLowerCase());
      if (res.mode === 'code') setCodeMode(true);
      else setSent(true);
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message ?? t('auth.sendFailed'));
    } finally {
      setLoading(false);
    }
  }

  async function handleCodeLogin() {
    if (!code.trim() || loading) return;
    setLoading(true);
    try {
      const data = await loginWithCode(email.trim().toLowerCase(), code.trim());
      await signIn({
        token:    data.token,
        userId:   data.userId,
        email:    data.email,
        prenom:   data.prenom,
        timezone: data.timezone,
      }, { language: data.language });
      router.replace(data.isNew ? '/(onboarding)/welcome' : '/(tabs)');
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message ?? t('auth.invalidCode'));
    } finally {
      setLoading(false);
    }
  }

  if (codeMode) {
    return (
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Text style={styles.emoji}>🔑</Text>
        <Text style={styles.title}>{t('auth.codeTitle')}</Text>
        <Text style={styles.subtitle}>
          {t('auth.codeSubtitle')}{'\n'}
          <Text style={styles.highlight}>{email.trim().toLowerCase()}</Text>
        </Text>

        <TextInput
          style={styles.input}
          value={code}
          onChangeText={setCode}
          placeholder={t('auth.codePlaceholder')}
          placeholderTextColor="#666"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          returnKeyType="go"
          onSubmitEditing={handleCodeLogin}
        />

        <TouchableOpacity
          style={[styles.btn, !code.trim() && styles.btnDisabled]}
          onPress={handleCodeLogin}
          disabled={!code.trim() || loading}
        >
          {loading
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.btnText}>{t('auth.signIn')}</Text>
          }
        </TouchableOpacity>

        <TouchableOpacity style={styles.linkBtn} onPress={() => { setCodeMode(false); setCode(''); }}>
          <Text style={styles.linkBtnText}>{t('auth.changeAddress')}</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  if (sent) {
    return (
      <View style={styles.container}>
        <Text style={styles.emoji}>📬</Text>
        <Text style={styles.title}>{t('auth.sentTitle')}</Text>
        <Text style={styles.subtitle}>
          {t('auth.sentSubtitle')}{'\n'}
          <Text style={styles.highlight}>{email}</Text>
        </Text>
        <TouchableOpacity style={styles.linkBtn} onPress={() => setSent(false)}>
          <Text style={styles.linkBtnText}>{t('auth.changeAddress')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <LanguageToggle style={styles.toggle} />
      <Text style={styles.emoji}>🎯</Text>
      <Text style={styles.title}>RedSignal</Text>
      <Text style={styles.subtitle}>{t('auth.emailSubtitle')}</Text>

      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        placeholder={t('auth.emailPlaceholder')}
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
          : <Text style={styles.btnText}>{t('auth.sendLink')}</Text>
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
  toggle:      { position: 'absolute', top: 64, right: 24 },
  linkBtnText: { color: '#6c63ff', fontSize: 16 },
});
