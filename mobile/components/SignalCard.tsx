import { View, Text, StyleSheet } from 'react-native';
import type { Signal } from '../lib/api';
import { ProfilBadge } from '../lib/profils';
import i18n from '../i18n';

export const SIGNAL_STYLES: Record<string, { bg: string; text: string }> = {
  critique:    { bg: '#450a0a', text: '#f87171' },
  important:   { bg: '#1c1917', text: '#fb923c' },
  opportunite: { bg: '#0f2c1f', text: '#4ade80' },
};

/** Libellé d'un niveau de signal (« 🔴 Critique » / « 🔴 Critical »). */
export function signalLabel(kind: string | null | undefined): string {
  const k = kind === 'critique' || kind === 'important' ? kind : 'opportunite';
  return i18n.t(`signal.${k}`);
}

/** Carte d'une priorité — écran Priorités et étape « Demain » du rituel. */
export default function SignalCard({ signal, index }: { signal: Signal; index: number }) {
  const style = SIGNAL_STYLES[signal.signal] ?? SIGNAL_STYLES.opportunite;
  return (
    <View style={[styles.card, { backgroundColor: style.bg }]}>
      <View style={styles.cardHeader}>
        <Text style={[styles.rank, { color: style.text }]}>#{index + 1}</Text>
        <Text style={[styles.signalLabel, { color: style.text }]}>{signalLabel(signal.signal)}</Text>
        <ProfilBadge profilId={signal.profilLie} style={styles.profilBadge} />
      </View>
      <Text style={styles.content}>{signal.content}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16, padding: 18, marginBottom: 14,
    borderWidth: 1, borderColor: '#ffffff15',
  },
  cardHeader:  { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  rank:        { fontSize: 20, fontWeight: '800' },
  signalLabel: { fontSize: 13, fontWeight: '700' },
  profilBadge: {
    marginLeft: 'auto', backgroundColor: '#4c1d95', color: '#c4b5fd',
    fontSize: 12, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10,
  },
  content: { color: '#fff', fontSize: 17, lineHeight: 24, marginBottom: 8 },
});
