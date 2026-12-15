import { View, Text, TouchableOpacity, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, type Language } from '../i18n';
import { chooseLanguage } from '../lib/languageSync';

/** Bascule « FR · EN » de l'écran de connexion (avant tout compte). */
export function LanguageToggle({ style }: { style?: StyleProp<ViewStyle> }) {
  const { i18n } = useTranslation();
  const current = i18n.language as Language;
  return (
    <View style={[styles.row, style]} accessibilityRole="radiogroup">
      {LANGUAGES.map((lang, i) => (
        <View key={lang} style={styles.row}>
          {i > 0 && <Text style={styles.sep}>·</Text>}
          <TouchableOpacity
            onPress={() => { if (lang !== current) chooseLanguage(lang, false); }}
            accessibilityRole="radio"
            accessibilityState={{ selected: lang === current }}
            accessibilityLabel={lang === 'fr' ? 'Français' : 'English'}
            hitSlop={8}
          >
            <Text style={[styles.label, lang === current && styles.active]}>{lang.toUpperCase()}</Text>
          </TouchableOpacity>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row:    { flexDirection: 'row', alignItems: 'center' },
  sep:    { color: '#555', marginHorizontal: 8, fontSize: 15 },
  label:  { color: '#777', fontSize: 15, fontWeight: '600' },
  active: { color: '#fff' },
});
