import { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { formatDeadline } from '../lib/labels';
import { useTranslation } from 'react-i18next';
import { locale } from '../i18n';

// Échéance (1.5.0) : sélecteur de date natif, aucune date passée possible,
// option « Pas d'échéance ». Valeur au format AAAA-MM-JJ (jour civil local).

function toYmd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fromYmd(v: string) {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function today() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export default function DeadlinePicker({ value, onChange, label: labelProp }: {
  value: string | null;
  onChange: (value: string | null) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const label = labelProp ?? t('deadline.label');
  const min = today();
  // Une échéance déjà passée (donnée ancienne) s'affiche, mais le sélecteur part d'aujourd'hui.
  const current = value && fromYmd(value) >= min ? fromYmd(value) : min;

  function handle(event: DateTimePickerEvent, date?: Date) {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'dismissed' || !date) return;
    onChange(toYmd(date < min ? min : date));
  }

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <TouchableOpacity style={styles.value} onPress={() => setOpen(o => !o)} accessibilityLabel={t('deadline.a11y', { label, value: value ? formatDeadline(value) : t('deadline.a11yNone') })}>
          <Text style={[styles.valueText, !value && styles.placeholder]}>{value ? formatDeadline(value) : t('deadline.none')}</Text>
          <Text style={styles.chevron}>📅</Text>
        </TouchableOpacity>
        {value && (
          <TouchableOpacity onPress={() => { onChange(null); setOpen(false); }} hitSlop={8}>
            <Text style={styles.clear}>{t('deadline.none')}</Text>
          </TouchableOpacity>
        )}
      </View>
      {open && (
        <>
          <DateTimePicker
            value={current}
            mode="date"
            minimumDate={min}
            display={Platform.OS === 'ios' ? 'inline' : 'default'}
            onChange={handle}
            locale={locale()}
            themeVariant="dark"
          />
          {Platform.OS === 'ios' && (
            <TouchableOpacity style={styles.done} onPress={() => { if (!value) onChange(toYmd(current)); setOpen(false); }}>
              <Text style={styles.doneText}>OK</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  row:   { flexDirection: 'row', alignItems: 'center', gap: 12 },
  value: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#1a1a2e', borderRadius: 10, borderWidth: 1, borderColor: '#2d2d4e', paddingHorizontal: 12, paddingVertical: 10,
  },
  valueText:   { color: '#fff', fontSize: 15 },
  placeholder: { color: '#888' },
  chevron:     { fontSize: 16 },
  clear:       { color: '#a5a0ff', fontSize: 13, fontWeight: '600' },
  done:        { alignSelf: 'flex-end', paddingVertical: 8, paddingHorizontal: 12 },
  doneText:    { color: '#a5a0ff', fontSize: 15, fontWeight: '700' },
});
