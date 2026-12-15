import { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { markTaskComplete } from '../lib/api';
import { useProfilNames } from '../lib/profils';
import { useTranslation } from 'react-i18next';

interface Props {
  question: string;
  taskId: string | null;
  profilLie?: string | null;
  nonNegociableLie?: string | null;
  // true for the midday signal reminder (shows a "tu retardes ton objectif" message
  // on "Pas encore"); false for the 18h "as-tu fait tes 3 priorités" confirmation,
  // which only wants a neutral acknowledgement.
  showRetardMessage: boolean;
  onDone?: () => void;
}

// Shared between the midday critical-signal reminder and the 18h confirmation
// check-in: a single question with "Oui" / "Pas encore" buttons.
export default function SignalCheckIn({ question, taskId, profilLie, nonNegociableLie, showRetardMessage, onDone }: Props) {
  const { getProfilName } = useProfilNames();
  const { t } = useTranslation();
  // Nom de la réalisation ; « principal » si elle est introuvable (supprimée).
  const objectif = getProfilName(profilLie) ?? t('checkin.mainGoal');
  const [submitting, setSubmitting] = useState(false);
  const [answered,   setAnswered]   = useState<'oui' | 'pas_encore' | null>(null);

  async function handleOui() {
    setSubmitting(true);
    try {
      if (taskId) await markTaskComplete(taskId, 'complete');
      setAnswered('oui');
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message ?? t('checkin.markFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  function handlePasEncore() {
    setAnswered('pas_encore');
  }

  if (answered === 'oui') {
    return (
      <View style={styles.doneBox}>
        <Text style={styles.doneIcon}>🙌</Text>
        <Text style={styles.doneText}>{t('checkin.wellDone')}</Text>
        {onDone && (
          <TouchableOpacity style={styles.backBtn} onPress={onDone}>
            <Text style={styles.backBtnText}>{t('common.close')}</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  if (answered === 'pas_encore') {
    return (
      <View style={styles.doneBox}>
        <Text style={styles.doneIcon}>💪</Text>
        {showRetardMessage ? (
          <Text style={styles.retardText}>
            {t('checkin.delayingPrefix')}<Text style={styles.retardBold}>{objectif}</Text>
            {nonNegociableLie ? ` : ${nonNegociableLie}.` : '.'}
          </Text>
        ) : (
          <Text style={styles.doneText}>{t('checkin.noted')}</Text>
        )}
        {onDone && (
          <TouchableOpacity style={styles.backBtn} onPress={onDone}>
            <Text style={styles.backBtnText}>{t('common.close')}</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  return (
    <View>
      <Text style={styles.question}>{question}</Text>
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.notYetBtn]}
          onPress={handlePasEncore}
          disabled={submitting}
        >
          <Text style={styles.notYetText}>{t('checkin.notYet')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, styles.doneBtn]}
          onPress={handleOui}
          disabled={submitting}
        >
          {submitting
            ? <ActivityIndicator size="small" color="#0f2c1f" />
            : <Text style={styles.doneBtnText}>{t('common.yes')}</Text>
          }
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  question: { color: '#fff', fontSize: 19, lineHeight: 26, fontWeight: '600', marginBottom: 24 },
  actions:  { flexDirection: 'row', gap: 12 },
  actionBtn: { flex: 1, borderRadius: 14, padding: 18, alignItems: 'center' },
  notYetBtn: { backgroundColor: '#16213e', borderWidth: 1, borderColor: '#2d2d4e' },
  notYetText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  doneBtn:    { backgroundColor: '#4ade80' },
  doneBtnText: { color: '#0f2c1f', fontSize: 16, fontWeight: '700' },
  doneBox:    { alignItems: 'center', paddingVertical: 24, paddingHorizontal: 8 },
  doneIcon:   { fontSize: 56, marginBottom: 16 },
  doneText:   { fontSize: 19, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 24 },
  retardText: { fontSize: 17, lineHeight: 24, color: '#fbbf24', textAlign: 'center', marginBottom: 24 },
  retardBold: { fontWeight: '800' },
  backBtn:    { backgroundColor: '#6c63ff', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14 },
  backBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
