import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity, TextInput, Alert, Platform, Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { registerPushToken, fetchProfils, setProfilActif, createProfils, updateContrainte, Profil, fetchMe, updateMe } from '../../lib/api';

const E164_RE = /^\+[1-9]\d{7,14}$/;
const MAX_PROFILS_ACTIFS = 2;

function hhmmToDate(hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

function dateToHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

type NotifTimeKey = 'heureNotifMatin' | 'heureNotifSoir' | 'heureNotifConfirmation' | 'heureRappelSignal';

export default function SettingsScreen() {
  const { user, signOut } = useAuth();
  const [notifEnabled,  setNotifEnabled]  = useState(false);
  const [notifLoading,  setNotifLoading]  = useState(false);
  const [profils,       setProfils]       = useState<Profil[]>([]);
  const [profilsLoading, setProfilsLoading] = useState<string | null>(null);

  const [heureNotifMatin,        setHeureNotifMatin]        = useState('08:00');
  const [heureNotifSoir,         setHeureNotifSoir]         = useState('21:00');
  const [heureNotifConfirmation, setHeureNotifConfirmation] = useState('18:00');
  const [heureRappelSignal,      setHeureRappelSignal]      = useState('12:00');
  const [phoneNumber,            setPhoneNumber]            = useState('');
  const [openPicker,             setOpenPicker]             = useState<NotifTimeKey | null>(null);
  const [savingSchedule,         setSavingSchedule]         = useState(false);
  const [showAddObjectif,        setShowAddObjectif]        = useState(false);
  const [newObjectifNom,         setNewObjectifNom]         = useState('');
  const [addingObjectif,         setAddingObjectif]         = useState(false);
  const [editingContrainte,      setEditingContrainte]      = useState<Profil | null>(null);
  const [contrainteText,         setContrainteText]         = useState('');
  const [savingContrainte,       setSavingContrainte]       = useState(false);

  const profilsActifsCount = profils.filter(p => p.actif).length;

  useEffect(() => {
    Notifications.getPermissionsAsync().then(({ status }) => {
      setNotifEnabled(status === 'granted');
    });
  }, []);

  useFocusEffect(useCallback(() => {
    fetchProfils().then(res => setProfils(res.profils)).catch(() => {});
    fetchMe().then(me => {
      setHeureNotifMatin(me.heureNotifMatin);
      setHeureNotifSoir(me.heureNotifSoir);
      setHeureNotifConfirmation(me.heureNotifConfirmation);
      setHeureRappelSignal(me.heureRappelSignal);
      setPhoneNumber(me.phoneNumber ?? '');
    }).catch(() => {});
  }, []));

  function onPickTime(key: NotifTimeKey, event: any, date?: Date) {
    if (Platform.OS === 'android') setOpenPicker(null);
    if (!date) return;
    const hhmm = dateToHHMM(date);
    if (key === 'heureNotifMatin')        setHeureNotifMatin(hhmm);
    if (key === 'heureNotifSoir')         setHeureNotifSoir(hhmm);
    if (key === 'heureNotifConfirmation') setHeureNotifConfirmation(hhmm);
    if (key === 'heureRappelSignal')      setHeureRappelSignal(hhmm);
  }

  async function saveSchedule() {
    if (phoneNumber && !E164_RE.test(phoneNumber)) {
      Alert.alert('Numéro invalide', 'Format attendu : +15145551234 (E.164)');
      return;
    }
    setSavingSchedule(true);
    try {
      await updateMe({
        heureNotifMatin,
        heureNotifSoir,
        heureNotifConfirmation,
        heureRappelSignal,
        phoneNumber: phoneNumber || null,
      });
      Alert.alert('Enregistré', 'Tes horaires de notification ont été mis à jour.');
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setSavingSchedule(false);
    }
  }

  async function toggleProfilActif(profil: Profil, value: boolean) {
    setProfilsLoading(profil.profilId);
    try {
      await setProfilActif(profil.profilId, value);
      setProfils(prev => prev.map(p => p.profilId === profil.profilId ? { ...p, actif: value } : p));
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setProfilsLoading(null);
    }
  }

  function openEditContrainte(profil: Profil) {
    setEditingContrainte(profil);
    setContrainteText(profil.contrainte ?? '');
  }

  async function handleSaveContrainte() {
    if (!editingContrainte) return;
    setSavingContrainte(true);
    try {
      const trimmed = contrainteText.trim();
      await updateContrainte(editingContrainte.profilId, trimmed);
      setProfils(prev => prev.map(p => p.profilId === editingContrainte.profilId
        ? { ...p, contrainte: trimmed || undefined, contrainteDate: new Date().toISOString(), besoinConfirmationContrainte: false }
        : p));
      setEditingContrainte(null);
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setSavingContrainte(false);
    }
  }

  async function handleAddObjectif() {
    const nom = newObjectifNom.trim();
    if (!nom) return;
    setAddingObjectif(true);
    try {
      await createProfils([{ nom }]);
      const res = await fetchProfils();
      setProfils(res.profils);
      setNewObjectifNom('');
      setShowAddObjectif(false);
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setAddingObjectif(false);
    }
  }

  async function toggleNotifications(value: boolean) {
    setNotifLoading(true);
    try {
      if (value) {
        const { status } = await Notifications.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(
            'Notifications désactivées',
            'Active les notifications dans Réglages > Pilotage.',
          );
          setNotifLoading(false);
          return;
        }
        const tokenData = await Notifications.getExpoPushTokenAsync();
        await registerPushToken(tokenData.data, user?.timezone ?? 'America/Montreal');
        setNotifEnabled(true);
      } else {
        setNotifEnabled(false);
      }
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setNotifLoading(false);
    }
  }

  async function handleSignOut() {
    Alert.alert('Déconnexion', 'Confirmer la déconnexion ?', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Déconnecter',
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/(auth)/');
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.header}>Réglages</Text>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>

        {/* Profile */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Profil</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Email</Text>
            <Text style={styles.value}>{user?.email ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Prénom</Text>
            <Text style={styles.value}>{user?.prenom ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Fuseau horaire</Text>
            <Text style={styles.value}>{user?.timezone ?? '—'}</Text>
          </View>
        </View>

        {/* Objectifs */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Objectifs</Text>
          {profils.length === 0 ? (
            <View style={styles.row}>
              <Text style={styles.hint}>Aucun objectif — capture des tâches pour en créer un plus tard.</Text>
            </View>
          ) : (
            profils.map(profil => (
              <View style={styles.objectifRow} key={profil.profilId}>
                <View style={styles.objectifRowMain}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>{profil.nom || profil.objectifEmotionnel || profil.profilId}</Text>
                    <Text style={styles.hint}>{profil.actif ? 'Actif' : 'Inactif'}</Text>
                  </View>
                  <Switch
                    value={profil.actif}
                    onValueChange={v => toggleProfilActif(profil, v)}
                    disabled={profilsLoading === profil.profilId}
                    trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
                    thumbColor="#fff"
                  />
                </View>
                <View style={styles.contrainteRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.contrainteHint}>
                      {profil.contrainte ? profil.contrainte : 'Aucune contrainte renseignée'}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => openEditContrainte(profil)}>
                    <Text style={styles.editContrainteBtn}>Modifier</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
          {profilsActifsCount < MAX_PROFILS_ACTIFS ? (
            <TouchableOpacity style={styles.addObjectifBtn} onPress={() => setShowAddObjectif(true)}>
              <Text style={styles.addObjectifBtnText}>+ Ajouter un objectif</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.row}>
              <Text style={styles.hint}>Maximum de 2 objectifs actifs atteint</Text>
            </View>
          )}
        </View>

        {/* Notifications */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notifications</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Push activées</Text>
              <Text style={styles.hint}>Matin : priorités — Midi : signal critique — Soir : lendemain — 18h : confirmation</Text>
            </View>
            <Switch
              value={notifEnabled}
              onValueChange={toggleNotifications}
              disabled={notifLoading}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
            />
          </View>

          <TouchableOpacity style={styles.row} onPress={() => setOpenPicker(openPicker === 'heureNotifMatin' ? null : 'heureNotifMatin')}>
            <Text style={styles.label}>Rappel du matin</Text>
            <Text style={styles.value}>{heureNotifMatin}</Text>
          </TouchableOpacity>
          {openPicker === 'heureNotifMatin' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifMatin)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifMatin', e, d)}
            />
          )}

          <TouchableOpacity style={styles.row} onPress={() => setOpenPicker(openPicker === 'heureNotifSoir' ? null : 'heureNotifSoir')}>
            <Text style={styles.label}>Annonce du soir</Text>
            <Text style={styles.value}>{heureNotifSoir}</Text>
          </TouchableOpacity>
          {openPicker === 'heureNotifSoir' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifSoir)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifSoir', e, d)}
            />
          )}

          <TouchableOpacity style={styles.row} onPress={() => setOpenPicker(openPicker === 'heureNotifConfirmation' ? null : 'heureNotifConfirmation')}>
            <Text style={styles.label}>Confirmation de fin de journée</Text>
            <Text style={styles.value}>{heureNotifConfirmation}</Text>
          </TouchableOpacity>
          {openPicker === 'heureNotifConfirmation' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifConfirmation)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifConfirmation', e, d)}
            />
          )}

          <TouchableOpacity style={styles.row} onPress={() => setOpenPicker(openPicker === 'heureRappelSignal' ? null : 'heureRappelSignal')}>
            <Text style={styles.label}>Rappel du signal critique (midi)</Text>
            <Text style={styles.value}>{heureRappelSignal}</Text>
          </TouchableOpacity>
          {openPicker === 'heureRappelSignal' && (
            <DateTimePicker
              value={hhmmToDate(heureRappelSignal)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureRappelSignal', e, d)}
            />
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Téléphone (optionnel)</Text>
              <Text style={styles.hint}>Si renseigné, la confirmation du soir arrive par SMS plutôt que par notification.</Text>
              <TextInput
                style={styles.input}
                value={phoneNumber}
                onChangeText={setPhoneNumber}
                placeholder="+15145551234"
                placeholderTextColor="#555"
                keyboardType="phone-pad"
                autoCapitalize="none"
              />
            </View>
          </View>

          <TouchableOpacity
            style={[styles.saveBtn, savingSchedule && styles.saveBtnDisabled]}
            onPress={saveSchedule}
            disabled={savingSchedule}
          >
            <Text style={styles.saveBtnText}>{savingSchedule ? 'Enregistrement…' : 'Enregistrer'}</Text>
          </TouchableOpacity>
        </View>

        {/* Info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Système</Text>
          <View style={styles.row}>
            <Text style={styles.label}>Version</Text>
            <Text style={styles.value}>1.0.0</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>User ID</Text>
            <Text style={[styles.value, styles.mono]} numberOfLines={1} ellipsizeMode="middle">
              {user?.userId ?? '—'}
            </Text>
          </View>
        </View>

        {/* Sign out */}
        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut}>
          <Text style={styles.signOutText}>Déconnexion</Text>
        </TouchableOpacity>

      </ScrollView>

      <Modal
        visible={showAddObjectif}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAddObjectif(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Ajouter un objectif</Text>
            <TextInput
              style={styles.input}
              value={newObjectifNom}
              onChangeText={setNewObjectifNom}
              placeholder="Ex. Achat maison"
              placeholderTextColor="#666"
              autoFocus
              returnKeyType="done"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => { setShowAddObjectif(false); setNewObjectifNom(''); }}
                disabled={addingObjectif}
              >
                <Text style={styles.modalCancelText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalConfirmBtn, !newObjectifNom.trim() && styles.saveBtnDisabled]}
                onPress={handleAddObjectif}
                disabled={!newObjectifNom.trim() || addingObjectif}
              >
                {addingObjectif
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.modalConfirmText}>Ajouter</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!editingContrainte}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingContrainte(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Contrainte actuelle</Text>
            <TextInput
              style={[styles.input, styles.contrainteModalInput]}
              value={contrainteText}
              onChangeText={setContrainteText}
              placeholder="Ex. Cote de crédit trop basse pour obtenir un financement"
              placeholderTextColor="#666"
              multiline
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setEditingContrainte(null)}
                disabled={savingContrainte}
              >
                <Text style={styles.modalCancelText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleSaveContrainte}
                disabled={savingContrainte}
              >
                {savingContrainte
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.modalConfirmText}>Enregistrer</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#1a1a2e' },
  header:       { fontSize: 26, fontWeight: '700', color: '#fff', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  section: {
    backgroundColor: '#16213e', borderRadius: 14,
    marginBottom: 16, overflow: 'hidden',
    borderWidth: 1, borderColor: '#2d2d4e',
  },
  sectionTitle: {
    color: '#6c63ff', fontSize: 13, fontWeight: '700', letterSpacing: 1,
    paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  objectifRow: {
    paddingHorizontal: 16, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  objectifRowMain: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  contrainteRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 10, gap: 8,
  },
  contrainteHint: { color: '#666', fontSize: 13, lineHeight: 18 },
  editContrainteBtn: { color: '#6c63ff', fontSize: 13, fontWeight: '600' },
  contrainteModalInput: { minHeight: 80, textAlignVertical: 'top' },
  label:       { color: '#aaa', fontSize: 16, flex: 1 },
  value:       { color: '#fff', fontSize: 16, flexShrink: 1, textAlign: 'right', marginLeft: 8 },
  mono:        { fontVariant: ['tabular-nums'], fontSize: 12, color: '#555' },
  hint:        { color: '#555', fontSize: 12, marginTop: 2 },
  signOutBtn: {
    backgroundColor: '#7f1d1d', borderRadius: 14, padding: 18,
    alignItems: 'center', marginTop: 8,
  },
  signOutText: { color: '#f87171', fontSize: 17, fontWeight: '700' },
  input: {
    backgroundColor: '#1a1a2e', borderRadius: 10, borderWidth: 1, borderColor: '#2d2d4e',
    color: '#fff', fontSize: 16, paddingHorizontal: 12, paddingVertical: 10, marginTop: 10,
  },
  saveBtn: {
    backgroundColor: '#6c63ff', borderRadius: 12, padding: 16,
    alignItems: 'center', margin: 16, marginTop: 4,
  },
  saveBtnDisabled: { opacity: 0.5 },
  saveBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  addObjectifBtn: {
    paddingHorizontal: 16, paddingVertical: 14,
    borderTopWidth: 1, borderTopColor: '#2d2d4e',
  },
  addObjectifBtnText: { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  modalCard: {
    width: '100%', backgroundColor: '#16213e', borderRadius: 16,
    borderWidth: 1, borderColor: '#2d2d4e', padding: 20,
  },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 16 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16, gap: 12 },
  modalCancelBtn: { paddingVertical: 12, paddingHorizontal: 16 },
  modalCancelText: { color: '#888', fontSize: 15, fontWeight: '600' },
  modalConfirmBtn: {
    backgroundColor: '#6c63ff', borderRadius: 10,
    paddingVertical: 12, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center',
  },
  modalConfirmText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
