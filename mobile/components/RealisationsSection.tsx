import { useCallback, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, Alert, Modal, ActivityIndicator, ScrollView,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  deleteProfil, fetchMe, fetchProfils, Profil, ProfilFields, profilStatus, setProfilStatus, updateMe, updateProfil,
} from '../lib/api';
import { usePremium } from '../lib/premium';
import { displayNameOf, useProfilNames } from '../lib/profils';
import { formatDeadline, jours } from '../lib/labels';
import { useTranslation } from 'react-i18next';
import { useSpeechInput } from '../lib/useSpeechInput';
import DeadlinePicker from './DeadlinePicker';

// Réglages › Réalisations (1.5.0) : actives, en pause, accomplies ; ajout et
// précision par l'entretien de clarification ; modification avec
// vérification de clarté ; jour de la revue hebdomadaire.

const MAX_ACTIVES = 2;
type Field = 'title' | 'why' | 'mainObstacle' | 'lever';

export default function RealisationsSection() {
  const { isPremium, openPaywall } = usePremium();
  const { refreshProfilNames } = useProfilNames();
  const { t } = useTranslation();
  const fieldLabel = (f: Field) => t(`goals.fields.${f}`);
  const JOURS = jours();
  const [profils,     setProfils]     = useState<Profil[]>([]);
  const [busy,        setBusy]        = useState<string | null>(null);
  const [showDone,    setShowDone]    = useState(false);
  const [editing,     setEditing]     = useState<Profil | null>(null);
  const [form,        setForm]        = useState<Required<Omit<ProfilFields, 'deadline'>> & { deadline: string | null }>({ title: '', why: '', mainObstacle: '', lever: '', deadline: null });
  const [saving,      setSaving]      = useState(false);
  const [jourRevue,   setJourRevue]   = useState(0);
  const [pickJour,    setPickJour]    = useState(false);
  const [dictField,   setDictField]   = useState<Field>('title');

  const fieldRefs = useRef<Partial<Record<Field, TextInput | null>>>({});
  const { listening, transcript, start, stop } = useSpeechInput({
    screen: 'realisations',
    onFinal: text => setForm(f => ({ ...f, [dictField]: f[dictField].trim() ? `${f[dictField].trim()} ${text}` : text })),
    onWriteInstead: () => fieldRefs.current[dictField]?.focus(),
  });

  const load = useCallback(() => {
    fetchProfils().then(r => setProfils(r.profils.sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99)))).catch(() => {});
    fetchMe().then(me => setJourRevue(me.jourRevue ?? 0)).catch(() => {});
  }, []);
  useFocusEffect(load);

  const actives  = profils.filter(p => profilStatus(p) === 'active');
  const pausees  = profils.filter(p => profilStatus(p) === 'en_pause');
  const accompl  = profils.filter(p => profilStatus(p) === 'accomplie');

  function openClarifier(mode: 'nouvelle' | 'preciser' | 'verification' | 'onboarding', profilId?: string) {
    router.push({ pathname: '/clarifier', params: { mode, from: 'reglages', ...(profilId ? { profilId } : {}) } });
  }

  function add() {
    if (actives.length >= MAX_ACTIVES) {
      Alert.alert(t('goals.maxTitle'), t('goals.maxBody'));
      return;
    }
    // Seul le premier entretien (aucune réalisation) est accessible sans Premium.
    if (!isPremium) {
      if (profils.length === 0) openClarifier('onboarding');
      else openPaywall('locked_feature');
      return;
    }
    openClarifier('nouvelle');
  }

  function preciser(p: Profil) {
    if (!isPremium) { openPaywall('locked_feature'); return; }
    openClarifier('preciser', p.profilId);
  }

  function openEdit(p: Profil) {
    setEditing(p);
    setForm({
      title: p.title || displayNameOf(p), why: p.why ?? '', mainObstacle: p.mainObstacle ?? p.contrainte ?? '',
      lever: p.lever ?? '', deadline: p.deadline ?? null,
    });
  }

  async function saveEdit() {
    if (!editing) return;
    if (!form.title.trim()) { Alert.alert(t('goals.goal'), t('goals.emptyTitle')); return; }
    setSaving(true);
    try {
      const target = editing;
      const { clarity } = await updateProfil(target.profilId, form);
      setEditing(null);
      load();
      refreshProfilNames();
      // §4 bis a : modification jugée vague → proposer 1 ou 2 relances (passable).
      if (clarity === 'vague') {
        Alert.alert(
          t('constraint.vagueTitle'),
          t('constraint.vagueBody'),
          [
            { text: t('common.skip'), style: 'cancel' },
            { text: t('constraint.clarify'), onPress: () => (isPremium ? openClarifier('verification', target.profilId) : openPaywall('locked_feature')) },
          ],
        );
      }
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(p: Profil, status: 'active' | 'en_pause' | 'accomplie') {
    setBusy(p.profilId);
    try {
      await setProfilStatus(p.profilId, status);
      load();
      refreshProfilNames();
      if (status === 'accomplie') router.push({ pathname: '/accomplie', params: { profilId: p.profilId } });
    } catch (e: any) {
      Alert.alert(t('goals.impossible'), e.message);
    } finally {
      setBusy(null);
    }
  }

  function confirmDelete(p: Profil) {
    Alert.alert(
      t('goals.deleteTitle'),
      t('goals.deleteBody', { goal: displayNameOf(p) }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'), style: 'destructive', onPress: async () => {
            setBusy(p.profilId);
            try { await deleteProfil(p.profilId); load(); refreshProfilNames(); }
            catch (e: any) { Alert.alert(t('common.error'), e.message); }
            finally { setBusy(null); }
          },
        },
      ],
    );
  }

  function more(p: Profil) {
    const status = profilStatus(p);
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [];
    if (status === 'active') {
      buttons.push({ text: t('goals.pause'), onPress: () => changeStatus(p, 'en_pause') });
      buttons.push({ text: t('goals.markDone'), onPress: () => changeStatus(p, 'accomplie') });
    } else {
      buttons.push({ text: t('goals.reactivate'), onPress: () => changeStatus(p, 'active') });
    }
    buttons.push({ text: t('common.delete'), style: 'destructive', onPress: () => confirmDelete(p) });
    buttons.push({ text: t('common.cancel'), style: 'cancel' });
    Alert.alert(displayNameOf(p), undefined, buttons);
  }

  function saveJour(j: number) {
    setPickJour(false);
    const prev = jourRevue;
    setJourRevue(j);
    updateMe({ jourRevue: j }).catch((e: any) => { setJourRevue(prev); Alert.alert(t('common.error'), e.message); });
  }

  function card(p: Profil) {
    const status = profilStatus(p);
    const obstacle = p.mainObstacle || p.contrainte;
    return (
      <View key={p.profilId} style={[styles.card, status !== 'active' && styles.cardInactive]}>
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>{displayNameOf(p)}</Text>
          {busy === p.profilId
            ? <ActivityIndicator color="#6c63ff" size="small" />
            : (
              <TouchableOpacity onPress={() => more(p)} hitSlop={10} accessibilityLabel={t('goals.actionsFor', { goal: displayNameOf(p) })}>
                <Text style={styles.more}>⋯</Text>
              </TouchableOpacity>
            )}
        </View>
        {p.deadline && <Text style={styles.meta}>{t('goals.deadline', { date: formatDeadline(p.deadline) })}</Text>}
        {obstacle ? <Text style={styles.meta}>{t('goals.obstacle', { obstacle })}</Text> : <Text style={styles.meta}>{t('goals.noObstacle')}</Text>}
        {p.lever && <Text style={styles.meta}>{t('goals.lever', { lever: p.lever })}</Text>}
        {status === 'active' && (
          <View style={styles.actions}>
            <TouchableOpacity onPress={() => openEdit(p)}><Text style={styles.action}>{t('common.edit')}</Text></TouchableOpacity>
            {p.clarity === 'vague' && (
              <TouchableOpacity onPress={() => preciser(p)}><Text style={[styles.action, styles.actionStrong]}>{t('goals.clarify')}</Text></TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{t('goals.section')}</Text>
      {profils.length === 0 && <Text style={styles.hint}>{t('goals.none')}</Text>}
      {actives.map(card)}

      {actives.length < MAX_ACTIVES ? (
        <TouchableOpacity style={styles.addBtn} onPress={add}>
          <Text style={styles.addText}>{t('goals.add')}</Text>
        </TouchableOpacity>
      ) : (
        <Text style={styles.hint}>{t('goals.maxHint')}</Text>
      )}

      {pausees.length > 0 && (
        <>
          <Text style={styles.groupLabel}>{t('goals.paused')}</Text>
          {pausees.map(card)}
        </>
      )}
      {accompl.length > 0 && (
        <>
          <TouchableOpacity onPress={() => setShowDone(v => !v)}>
            <Text style={styles.groupLabel}>{t('goals.done', { count: accompl.length })} {showDone ? '▾' : '▸'}</Text>
          </TouchableOpacity>
          {showDone && accompl.map(card)}
        </>
      )}

      <TouchableOpacity style={styles.row} onPress={() => setPickJour(true)}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t('goals.weeklyReview')}</Text>
          <Text style={styles.hint2}>{t('goals.weeklyHint')}</Text>
        </View>
        <Text style={styles.value}>{JOURS[jourRevue]} ›</Text>
      </TouchableOpacity>

      <Modal visible={pickJour} transparent animationType="fade" onRequestClose={() => setPickJour(false)}>
        <View style={styles.overlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{t('goals.reviewDay')}</Text>
            {JOURS.map((j, i) => (
              <TouchableOpacity key={j} style={styles.dayRow} onPress={() => saveJour(i)}>
                <Text style={[styles.dayText, i === jourRevue && styles.daySelected]}>{j}{i === jourRevue ? '  ✓' : ''}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>

      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.overlay}>
          <View style={[styles.modal, { maxHeight: '90%' }]}>
            <Text style={styles.modalTitle}>{t('goals.editTitle')}</Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              {(['title', 'why', 'mainObstacle', 'lever'] as Field[]).map(f => (
                <View key={f} style={{ marginBottom: 10 }}>
                  <Text style={styles.fieldLabel}>{fieldLabel(f)}</Text>
                  <View style={styles.fieldRow}>
                    <TextInput
                      ref={el => { fieldRefs.current[f] = el; }}
                      style={styles.input}
                      value={listening && dictField === f ? transcript : form[f]}
                      onChangeText={v => setForm(s => ({ ...s, [f]: v }))}
                      editable={!listening}
                      multiline={f !== 'title'}
                      placeholder={f === 'why' ? t('goals.whyPlaceholder') : fieldLabel(f)}
                      placeholderTextColor="#666"
                    />
                    <TouchableOpacity
                      style={[styles.mic, listening && dictField === f && styles.micOn]}
                      onPress={() => { if (listening) { stop(); return; } setDictField(f); start(); }}
                      accessibilityLabel={t('goals.dictate', { field: fieldLabel(f) })}
                    >
                      <Text>{listening && dictField === f ? '⏹' : '🎙'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
              <DeadlinePicker value={form.deadline} onChange={deadline => setForm(s => ({ ...s, deadline }))} />
            </ScrollView>
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setEditing(null)} disabled={saving}><Text style={styles.cancel}>{t('common.cancel')}</Text></TouchableOpacity>
              <TouchableOpacity style={styles.confirm} onPress={saveEdit} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmText}>{t('common.save')}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { backgroundColor: '#16213e', borderRadius: 14, marginBottom: 16, overflow: 'hidden', borderWidth: 1, borderColor: '#2d2d4e' },
  sectionTitle: { color: '#6c63ff', fontSize: 13, fontWeight: '700', letterSpacing: 1, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, textTransform: 'uppercase' },
  hint:  { color: '#666', fontSize: 13, paddingHorizontal: 16, paddingVertical: 12 },
  card:  { paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: '#2d2d4e' },
  cardInactive: { opacity: 0.6 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { color: '#fff', fontSize: 16, fontWeight: '600', flex: 1, lineHeight: 22 },
  more:  { color: '#aaa', fontSize: 22, paddingHorizontal: 4 },
  meta:  { color: '#888', fontSize: 13, lineHeight: 19, marginTop: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 10 },
  action:  { color: '#6c63ff', fontSize: 14, fontWeight: '600' },
  actionStrong: { color: '#fbbf24' },
  addBtn:  { paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: '#2d2d4e' },
  addText: { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  groupLabel: { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  row:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: '#2d2d4e' },
  label: { color: '#aaa', fontSize: 16 },
  hint2: { color: '#555', fontSize: 12, marginTop: 2 },
  value: { color: '#fff', fontSize: 16, marginLeft: 8 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modal:  { width: '100%', backgroundColor: '#16213e', borderRadius: 16, borderWidth: 1, borderColor: '#2d2d4e', padding: 20 },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 12 },
  dayRow:  { paddingVertical: 12 },
  dayText: { color: '#ccc', fontSize: 16 },
  daySelected: { color: '#a5a0ff', fontWeight: '700' },
  fieldLabel: { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginBottom: 6 },
  fieldRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  input: {
    flex: 1, backgroundColor: '#1a1a2e', borderRadius: 10, borderWidth: 1, borderColor: '#2d2d4e',
    color: '#fff', fontSize: 15, paddingHorizontal: 12, paddingVertical: 10,
  },
  mic:   { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: '#6c63ff', alignItems: 'center', justifyContent: 'center' },
  micOn: { backgroundColor: '#6c63ff', borderColor: '#fff' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginTop: 16, gap: 16 },
  cancel:  { color: '#888', fontSize: 15, fontWeight: '600' },
  confirm: { backgroundColor: '#6c63ff', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 20 },
  confirmText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
