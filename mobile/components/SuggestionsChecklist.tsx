import { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Suggestion, respondToSuggestion } from '../lib/api';
import { useTranslation } from 'react-i18next';

interface Props {
  suggestions: Suggestion[];
  profilNoms?: Record<string, string>;
  submitLabel?: string;
  onDone: () => void;
}

// Shared between the onboarding suggestions step and the Priorities review
// screen. Checked items are accepted; unchecked items are explicitly
// rejected so they don't linger as "pending" and keep resurfacing the
// "new ideas" banner on every future load.
export default function SuggestionsChecklist({ suggestions, profilNoms, submitLabel, onDone }: Props) {
  const [checked, setChecked] = useState<Record<string, boolean>>(
    () => Object.fromEntries(suggestions.map(s => [s.suggestionId, true]))
  );
  const [submitting, setSubmitting] = useState(false);
  const { t } = useTranslation();

  function toggle(id: string) {
    setChecked(prev => ({ ...prev, [id]: !prev[id] }));
  }

  async function handleSubmit() {
    const selected   = suggestions.filter(s => checked[s.suggestionId]);
    const unselected = suggestions.filter(s => !checked[s.suggestionId]);

    setSubmitting(true);
    try {
      for (const s of selected) {
        await respondToSuggestion(s.suggestionId, true);
      }
      for (const s of unselected) {
        await respondToSuggestion(s.suggestionId, false);
      }
      onDone();
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message ?? t('suggestions.addFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View>
      {suggestions.map(s => (
        <TouchableOpacity
          key={s.suggestionId}
          style={styles.row}
          onPress={() => toggle(s.suggestionId)}
          disabled={submitting}
        >
          <View style={[styles.checkbox, checked[s.suggestionId] && styles.checkboxChecked]}>
            {checked[s.suggestionId] && <Text style={styles.checkmark}>✓</Text>}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.content}>{s.content}</Text>
            {profilNoms?.[s.profilId] && (
              <Text style={styles.profil}>{profilNoms[s.profilId]}</Text>
            )}
          </View>
        </TouchableOpacity>
      ))}

      <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit} disabled={submitting}>
        {submitting
          ? <ActivityIndicator color="#fff" />
          : <Text style={styles.submitText}>{submitLabel ?? t('suggestions.addSelected')}</Text>
        }
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 16 },
  checkbox: {
    width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: '#6c63ff',
    alignItems: 'center', justifyContent: 'center', marginTop: 2,
  },
  checkboxChecked: { backgroundColor: '#6c63ff' },
  checkmark:  { color: '#fff', fontSize: 14, fontWeight: '700' },
  content:    { color: '#fff', fontSize: 16, lineHeight: 22 },
  profil:     { color: '#888', fontSize: 12, marginTop: 4 },
  submitBtn: {
    backgroundColor: '#6c63ff', borderRadius: 12, paddingVertical: 18,
    alignItems: 'center', marginTop: 8,
  },
  submitText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
