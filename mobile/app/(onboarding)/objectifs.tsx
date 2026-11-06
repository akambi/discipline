import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, TouchableWithoutFeedback, Keyboard,
  ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import { router } from 'expo-router';
import { createProfils, generateSuggestionsForProfil, Suggestion } from '../../lib/api';
import { usePremium } from '../../lib/premium';

const MAX_OBJECTIFS = 2;

interface ObjectifDraft {
  nom: string;
  contrainte: string;
}

export default function ObjectifsScreen() {
  const [objectifs, setObjectifs] = useState<ObjectifDraft[]>([{ nom: '', contrainte: '' }]);
  const [loading,   setLoading]   = useState(false);
  const { isPremium } = usePremium();

  const nonVides = objectifs.filter(o => o.nom.trim());

  function updateNom(index: number, value: string) {
    setObjectifs(prev => prev.map((o, i) => (i === index ? { ...o, nom: value } : o)));
  }

  function updateContrainte(index: number, value: string) {
    setObjectifs(prev => prev.map((o, i) => (i === index ? { ...o, contrainte: value } : o)));
  }

  function addObjectif() {
    if (objectifs.length >= MAX_OBJECTIFS) return;
    setObjectifs(prev => [...prev, { nom: '', contrainte: '' }]);
  }

  function removeObjectif(index: number) {
    setObjectifs(prev => prev.filter((_, i) => i !== index));
  }

  async function handleContinue() {
    if (nonVides.length === 0) return;
    setLoading(true);
    try {
      const payload = nonVides.map(o => {
        const contrainte = o.contrainte.trim();
        return contrainte ? { nom: o.nom.trim(), contrainte } : { nom: o.nom.trim() };
      });
      const { profils } = await createProfils(payload);

      // Paywall juste après la création de la première réalisation : l'utilisateur
      // a vu la valeur de l'app. Les suggestions (appel IA) sont réservées au
      // premium ; pour un nouvel abonné, la passe du soir les générera.
      if (!isPremium) {
        router.replace({ pathname: '/paywall', params: { source: 'onboarding' } });
        return;
      }

      const allSuggestions: Suggestion[] = [];
      for (const p of profils) {
        try {
          const res = await generateSuggestionsForProfil(p.profilId);
          allSuggestions.push(...res.suggestions);
        } catch {
          // Best-effort: onboarding still continues if generation fails for a profil
        }
      }

      if (allSuggestions.length > 0) {
        router.replace({ pathname: '/(onboarding)/suggestions', params: { suggestions: JSON.stringify(allSuggestions) } });
      } else {
        router.replace('/(tabs)/');
      }
    } catch (e: any) {
      Alert.alert('Erreur', e.message ?? 'Impossible de créer tes réalisations');
    } finally {
      setLoading(false);
    }
  }

  function handleSkip() {
    router.replace('/(tabs)/');
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.emoji}>🎯</Text>
          <Text style={styles.title}>Quelle réalisation te rendrait le plus fier dans les prochains mois ?</Text>
          <Text style={styles.subtitle}>
            Une ou deux réalisations maximum — tu pourras les ajuster plus tard dans Réglages.
          </Text>

          {objectifs.map((o, i) => (
            <View key={i} style={styles.objectifBlock}>
              <View style={styles.row}>
                <TextInput
                  style={styles.input}
                  value={o.nom}
                  onChangeText={t => updateNom(i, t)}
                  placeholder="Ex. Achat maison"
                  placeholderTextColor="#666"
                  returnKeyType="done"
                />
                {objectifs.length > 1 && (
                  <TouchableOpacity style={styles.removeBtn} onPress={() => removeObjectif(i)}>
                    <Text style={styles.removeBtnText}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>
              <Text style={styles.contrainteLabel}>Une contrainte qui te freine actuellement ? (optionnel)</Text>
              <TextInput
                style={styles.contrainteInput}
                value={o.contrainte}
                onChangeText={t => updateContrainte(i, t)}
                placeholder="Ex. Cote de crédit trop basse pour obtenir un financement"
                placeholderTextColor="#666"
                multiline
                returnKeyType="done"
              />
            </View>
          ))}

          {objectifs.length < MAX_OBJECTIFS && (
            <TouchableOpacity style={styles.addBtn} onPress={addObjectif}>
              <Text style={styles.addBtnText}>+ Ajouter une réalisation</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.btn, nonVides.length === 0 && styles.btnDisabled]}
            onPress={handleContinue}
            disabled={nonVides.length === 0 || loading}
          >
            {loading
              ? <ActivityIndicator color="#fff" />
              : <Text style={styles.btnText}>Continuer</Text>
            }
          </TouchableOpacity>

          <TouchableOpacity style={styles.skipBtn} onPress={handleSkip} disabled={loading}>
            <Text style={styles.skipBtnText}>Passer pour l'instant</Text>
          </TouchableOpacity>
        </ScrollView>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  content:   { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 32, paddingVertical: 48 },
  emoji:     { fontSize: 48, textAlign: 'center', marginBottom: 16 },
  title:     { fontSize: 24, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 12, lineHeight: 32 },
  subtitle:  { fontSize: 14, color: '#aaa', textAlign: 'center', marginBottom: 32, lineHeight: 20 },
  objectifBlock: { marginBottom: 20 },
  row:       { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  input: {
    flex: 1, backgroundColor: '#16213e', color: '#fff',
    fontSize: 17, padding: 16, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  removeBtn: {
    width: 44, height: 44, borderRadius: 12, backgroundColor: '#16213e',
    borderWidth: 1, borderColor: '#2d2d4e', alignItems: 'center', justifyContent: 'center',
  },
  removeBtnText: { color: '#f87171', fontSize: 18 },
  contrainteLabel: { color: '#888', fontSize: 13, marginBottom: 6 },
  contrainteInput: {
    backgroundColor: '#16213e', color: '#fff',
    fontSize: 15, padding: 14, borderRadius: 12,
    borderWidth: 1, borderColor: '#2d2d4e', minHeight: 50,
  },
  addBtn:     { paddingVertical: 12, marginBottom: 24 },
  addBtnText: { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  btn: {
    backgroundColor: '#6c63ff', borderRadius: 12,
    paddingVertical: 18, alignItems: 'center', marginBottom: 12,
  },
  btnDisabled: { opacity: 0.4 },
  btnText:     { color: '#fff', fontSize: 17, fontWeight: '700' },
  skipBtn:     { paddingVertical: 12, alignItems: 'center' },
  skipBtnText: { color: '#888', fontSize: 15 },
});
