import { useMemo, useState } from 'react';
import { Modal, View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { searchTimezones, engineTimezones, timezoneLabel, getDeviceTimezone, type TimezoneSource } from '../lib/timezone';
import { useTranslation } from 'react-i18next';
import type { Language } from '../i18n';

interface Props {
  visible:  boolean;
  current:  string | null;
  source:   TimezoneSource;
  onPick:   (tz: string) => void;
  onAuto:   () => void;
  onClose:  () => void;
}

/** Choix manuel du fuseau (Réglages), avec retour à la détection automatique. */
export default function TimezonePicker({ visible, current, source, onPick, onAuto, onClose }: Props) {
  const [query, setQuery] = useState('');
  const { t, i18n } = useTranslation();
  const lang    = i18n.language as Language;
  const extra   = useMemo(() => engineTimezones(), []);
  const options = useMemo(() => searchTimezones(query, extra, lang), [query, extra, lang]);
  const device  = getDeviceTimezone();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>{t('timezone.title')}</Text>
          <TouchableOpacity onPress={onClose} accessibilityRole="button">
            <Text style={styles.close}>{t('common.close')}</Text>
          </TouchableOpacity>
        </View>

        {source === 'manual' && device && (
          <TouchableOpacity style={styles.autoBtn} onPress={onAuto} accessibilityRole="button">
            <Text style={styles.autoText}>{t('timezone.backToAuto')}</Text>
            <Text style={styles.autoHint}>{t('timezone.deviceTz', { tz: timezoneLabel(device, lang) })}</Text>
          </TouchableOpacity>
        )}

        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder={t('timezone.search')}
          placeholderTextColor="#666"
          autoCorrect={false}
          autoCapitalize="none"
        />
        {!query && <Text style={styles.sectionLabel}>{t('timezone.common')}</Text>}

        <FlatList
          data={options}
          keyExtractor={o => o.tz}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.empty}>{t('timezone.empty')}</Text>}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.item} onPress={() => onPick(item.tz)} accessibilityRole="button">
              <View style={{ flex: 1 }}>
                <Text style={styles.itemLabel}>{item.label}</Text>
                <Text style={styles.itemTz}>{item.tz}</Text>
              </View>
              {item.tz === current && <Text style={styles.check}>✓</Text>}
            </TouchableOpacity>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#0f0f0f' },
  header:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  title:        { color: '#fff', fontSize: 20, fontWeight: '700' },
  close:        { color: '#6c63ff', fontSize: 16 },
  autoBtn:      { marginHorizontal: 16, marginBottom: 12, padding: 14, borderRadius: 10, backgroundColor: '#1a1a2e' },
  autoText:     { color: '#6c63ff', fontSize: 16, fontWeight: '600' },
  autoHint:     { color: '#aaa', fontSize: 13, marginTop: 4 },
  search:       { marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 10, backgroundColor: '#1a1a1a', color: '#fff', fontSize: 16 },
  sectionLabel: { color: '#888', fontSize: 13, marginHorizontal: 16, marginVertical: 6, textTransform: 'uppercase' },
  item:         { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#333' },
  itemLabel:    { color: '#fff', fontSize: 16 },
  itemTz:       { color: '#777', fontSize: 12, marginTop: 2 },
  check:        { color: '#6c63ff', fontSize: 18, marginLeft: 8 },
  empty:        { color: '#888', textAlign: 'center', marginTop: 24 },
});
