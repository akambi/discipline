import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
  TouchableWithoutFeedback, Keyboard,
} from 'react-native';
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchProfils, updateContrainte, generateSuggestionsForProfil, Profil } from '../lib/api';
import { displayNameOf } from '../lib/profils';
import { useTranslation } from 'react-i18next';

type Mode = 'choix' | 'edition';

export default function ConfirmerContrainteScreen() {
  const { profilId } = useLocalSearchParams<{ profilId: string }>();
  const [profil,    setProfil]    = useState<Profil | null>(null);
  const [loading,   setLoading]   = useState(true);
  const [mode,      setMode]      = useState<Mode>('choix');
  const [texte,     setTexte]     = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { t } = useTranslation();

  useFocusEffect(useCallback(() => {
    fetchProfils()
      .then(res => {
        const p = res.profils.find(p => p.profilId === profilId) ?? null;
        setProfil(p);
        setTexte(p?.contrainte ?? '');
      })
      .catch((e: any) => Alert.alert(t('common.error'), e.message))
      .finally(() => setLoading(false));
  }, [profilId]));

  async function finish() {
    try {
      await generateSuggestionsForProfil(profilId);
    } catch {
      // Best-effort: la contrainte est déjà à jour même si la génération échoue
    }
    router.back();
  }

  async function handleToujoursValide() {
    if (!profil) return;
    setSubmitting(true);
    try {
      await updateContrainte(profil.profilId, profil.contrainte ?? '');
      await finish();
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleValiderNouvelle() {
    if (!profil) return;
    setSubmitting(true);
    try {
      const res = await updateContrainte(profil.profilId, texte.trim());
      await finish();
      // 1.5.0 (§4 bis a) : contrainte jugée vague → proposer 1 ou 2 relances (passable).
      if (res.clarity === 'vague') {
        Alert.alert(t('constraint.vagueTitle'), t('constraint.vagueBody'), [
          { text: t('common.skip'), style: 'cancel' },
          { text: t('constraint.clarify'), onPress: () => router.push({ pathname: '/clarifier', params: { mode: 'verification', profilId: profil.profilId, from: 'contrainte' } }) },
        ]);
      }
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t('constraint.title')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#6c63ff" style={{ marginTop: 60 }} />
      ) : !profil ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t('constraint.notFound')}</Text>
        </View>
      ) : (
        <KeyboardAvoidingView style={styles.flexFull} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
            <View style={styles.content}>
              <Text style={styles.subtitle}>{t('constraint.intro', { goal: displayNameOf(profil) })}</Text>
              <View style={styles.contrainteBox}>
                <Text style={styles.contrainteText}>{profil.contrainte}</Text>
              </View>

              {mode === 'choix' ? (
                <>
                  <TouchableOpacity
                    style={styles.btn}
                    onPress={handleToujoursValide}
                    disabled={submitting}
                  >
                    {submitting
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={styles.btnText}>{t('constraint.stillValid')}</Text>
                    }
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.btn, styles.btnSecondary]}
                    onPress={() => setMode('edition')}
                    disabled={submitting}
                  >
                    <Text style={[styles.btnText, { color: '#aaa' }]}>{t('constraint.newOne')}</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <TextInput
                    style={styles.editInput}
                    value={texte}
                    onChangeText={setTexte}
                    multiline
                    autoFocus
                    placeholder={t('constraint.placeholder')}
                    placeholderTextColor="#666"
                  />
                  <TouchableOpacity
                    style={styles.btn}
                    onPress={handleValiderNouvelle}
                    disabled={submitting}
                  >
                    {submitting
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={styles.btnText}>{t('checkin.validate')}</Text>
                    }
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.skipBtn} onPress={() => setMode('choix')} disabled={submitting}>
                    <Text style={styles.skipBtnText}>{t('common.back')}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </TouchableWithoutFeedback>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:  { flex: 1, backgroundColor: '#1a1a2e' },
  flexFull:   { flex: 1 },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
  },
  header:     { fontSize: 20, fontWeight: '700', color: '#fff', flex: 1 },
  closeBtn:   { fontSize: 22, color: '#666', paddingLeft: 16 },
  content:    { padding: 24 },
  subtitle:   { color: '#aaa', fontSize: 15, lineHeight: 22, marginBottom: 16 },
  contrainteBox: {
    backgroundColor: '#16213e', borderRadius: 12, padding: 16,
    borderWidth: 1, borderColor: '#2d2d4e', marginBottom: 28,
  },
  contrainteText: { color: '#fff', fontSize: 16, lineHeight: 22 },
  btn: {
    backgroundColor: '#6c63ff', borderRadius: 12,
    paddingVertical: 16, alignItems: 'center', marginBottom: 12,
  },
  btnSecondary: { backgroundColor: '#16213e', borderWidth: 1, borderColor: '#444' },
  btnText:      { color: '#fff', fontSize: 16, fontWeight: '700' },
  editInput: {
    backgroundColor: '#16213e', color: '#fff',
    fontSize: 16, padding: 16, borderRadius: 12,
    borderWidth: 1, borderColor: '#6c63ff', marginBottom: 20, minHeight: 100,
  },
  skipBtn:     { paddingVertical: 12, alignItems: 'center' },
  skipBtnText: { color: '#888', fontSize: 15 },
  emptyBox:   { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  emptyText:  { color: '#666', fontSize: 15, textAlign: 'center' },
});
