import { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { currentLanguage, setLanguage, type Language } from '../../i18n';

// 1.6.0 — premier écran d'une nouvelle installation, avant la connexion.
// La langue de l'appareil est présélectionnée et s'applique dès qu'on touche
// une option ; « Continuer » enregistre le choix (source manual).
const OPTIONS: { lang: Language; label: string }[] = [
  { lang: 'fr', label: 'Français' },
  { lang: 'en', label: 'English' },
];

export default function LanguageScreen() {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Language>(currentLanguage());

  async function pick(lang: Language) {
    setSelected(lang);
    // Aperçu immédiat, sans valider le choix (toujours « device »).
    await setLanguage(lang, 'device');
  }

  async function handleContinue() {
    await setLanguage(selected, 'manual');
    router.replace('/(auth)');
  }

  return (
    <View style={styles.container}>
      <Text style={styles.emoji}>🌐</Text>
      <Text style={styles.title}>{t('auth.language.title')}</Text>
      <Text style={styles.subtitle}>{t('auth.language.subtitle')}</Text>

      {OPTIONS.map(o => (
        <TouchableOpacity
          key={o.lang}
          style={[styles.option, selected === o.lang && styles.optionSelected]}
          onPress={() => pick(o.lang)}
          accessibilityRole="radio"
          accessibilityState={{ selected: selected === o.lang }}
        >
          <Text style={styles.optionText}>{o.label}</Text>
          {selected === o.lang && <Text style={styles.check}>✓</Text>}
        </TouchableOpacity>
      ))}

      <TouchableOpacity style={styles.btn} onPress={handleContinue}>
        <Text style={styles.btnText}>{t('common.continue')}</Text>
      </TouchableOpacity>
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
  title:    { fontSize: 28, fontWeight: '700', color: '#fff', marginBottom: 8, textAlign: 'center' },
  subtitle: { fontSize: 15, color: '#aaa', textAlign: 'center', marginBottom: 36, lineHeight: 22 },
  option: {
    width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#16213e', borderRadius: 12, borderWidth: 1, borderColor: '#2d2d4e',
    paddingVertical: 18, paddingHorizontal: 20, marginBottom: 12,
  },
  optionSelected: { borderColor: '#6c63ff' },
  optionText: { color: '#fff', fontSize: 18, fontWeight: '600' },
  check:      { color: '#6c63ff', fontSize: 18, fontWeight: '700' },
  btn: {
    marginTop: 24, width: '100%', backgroundColor: '#6c63ff',
    padding: 18, borderRadius: 12, alignItems: 'center',
  },
  btnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
});
