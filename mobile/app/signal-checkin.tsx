import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import SignalCheckIn from '../components/SignalCheckIn';
import { useTranslation } from 'react-i18next';

export default function SignalCheckInScreen() {
  const params = useLocalSearchParams<{
    taskId?: string;
    question?: string;
    content?: string;
    profilLie?: string;
    nonNegociableLie?: string;
  }>();
  const { t } = useTranslation();

  const question = params.question || params.content || t('signal.defaultQuestion');

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t('signal.middayTitle')}</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.closeBtn}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={{ padding: 20 }}>
        <SignalCheckIn
          question={question}
          taskId={params.taskId ?? null}
          profilLie={params.profilLie}
          nonNegociableLie={params.nonNegociableLie}
          showRetardMessage={true}
          onDone={() => router.back()}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:  { flex: 1, backgroundColor: '#1a1a2e' },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16,
  },
  header:     { fontSize: 22, fontWeight: '700', color: '#fff', flex: 1 },
  closeBtn:   { fontSize: 22, color: '#666', paddingLeft: 16 },
});
