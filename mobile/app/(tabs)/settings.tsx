import { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity, TextInput, Alert, Platform, Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import { useAuth } from '../../lib/auth';
import { fetchProfils, deleteProfil, createProfils, updateContrainte, Profil, fetchMe, updateMe, deleteAccount, logEvent, syncSubscription } from '../../lib/api';
import { usePremium } from '../../lib/premium';
import { hasActivePremium, openManageSubscriptions, premiumEntitlement, restore, STORE_NAME } from '../../lib/purchases';
import { subscriptionStatusLabel } from '../../lib/paywallText';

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
type NotifActiveKey = 'notifMatinActive' | 'notifMidiActive' | 'notifSoirActive' | 'notifConfirmationActive';

export default function SettingsScreen() {
  const { user, signOut } = useAuth();
  const { isPremium, customerInfo, server, setCustomerInfo, setServer, openPaywall, refresh: refreshPremium } = usePremium();
  const [restoring, setRestoring] = useState(false);
  const entitlement = premiumEntitlement(customerInfo);
  const subStatus   = subscriptionStatusLabel(entitlement, server?.complimentary === true);
  // Abonnement store qui se renouvelle : la suppression du compte ne l'annule pas.
  const storeSubscriptionRenews = !!entitlement?.isActive && entitlement.willRenew;
  const [profils,       setProfils]       = useState<Profil[]>([]);
  const [profilsLoading, setProfilsLoading] = useState<string | null>(null);

  const [heureNotifMatin,        setHeureNotifMatin]        = useState('08:00');
  const [heureNotifSoir,         setHeureNotifSoir]         = useState('21:00');
  const [heureNotifConfirmation, setHeureNotifConfirmation] = useState('18:00');
  const [heureRappelSignal,      setHeureRappelSignal]      = useState('12:00');
  const [phoneNumber,            setPhoneNumber]            = useState('');
  const [openPicker,             setOpenPicker]             = useState<NotifTimeKey | null>(null);
  const [savingSchedule,         setSavingSchedule]         = useState(false);
  const [notifMatinActive,        setNotifMatinActive]        = useState(true);
  const [notifMidiActive,         setNotifMidiActive]         = useState(true);
  const [notifSoirActive,         setNotifSoirActive]         = useState(true);
  const [notifConfirmationActive, setNotifConfirmationActive] = useState(true);
  const [showAddObjectif,        setShowAddObjectif]        = useState(false);
  const [newObjectifNom,         setNewObjectifNom]         = useState('');
  const [addingObjectif,         setAddingObjectif]         = useState(false);
  const [editingContrainte,      setEditingContrainte]      = useState<Profil | null>(null);
  const [contrainteText,         setContrainteText]         = useState('');
  const [savingContrainte,       setSavingContrainte]       = useState(false);
  const [deletingAccount,        setDeletingAccount]        = useState(false);

  const profilsActifsCount = profils.length;

  useFocusEffect(useCallback(() => {
    refreshPremium();
    fetchProfils().then(res => setProfils(res.profils)).catch(() => {});
    fetchMe().then(me => {
      setHeureNotifMatin(me.heureNotifMatin);
      setHeureNotifSoir(me.heureNotifSoir);
      setHeureNotifConfirmation(me.heureNotifConfirmation);
      setHeureRappelSignal(me.heureRappelSignal);
      setPhoneNumber(me.phoneNumber ?? '');
      setNotifMatinActive(me.notifMatinActive);
      setNotifMidiActive(me.notifMidiActive);
      setNotifSoirActive(me.notifSoirActive);
      setNotifConfirmationActive(me.notifConfirmationActive);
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

  function confirmDeleteProfil(profil: Profil) {
    const nom = profil.nom || profil.objectifEmotionnel || profil.profilId;
    Alert.alert(
      'Supprimer cette réalisation ?',
      `"${nom}" sera supprimée définitivement. Les tâches déjà créées ne seront pas affectées.`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Supprimer', style: 'destructive', onPress: () => handleDeleteProfil(profil) },
      ],
    );
  }

  async function handleDeleteProfil(profil: Profil) {
    setProfilsLoading(profil.profilId);
    try {
      await deleteProfil(profil.profilId);
      setProfils(prev => prev.filter(p => p.profilId !== profil.profilId));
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
      const hadNone = profils.length === 0;
      await createProfils([{ nom }]);
      const res = await fetchProfils();
      setProfils(res.profils);
      setNewObjectifNom('');
      setShowAddObjectif(false);
      // Première réalisation créée hors onboarding : moment du paywall.
      if (hadNone && !isPremium) openPaywall('onboarding');
    } catch (e: any) {
      Alert.alert('Erreur', e.message);
    } finally {
      setAddingObjectif(false);
    }
  }

  const NOTIF_ACTIVE_SETTERS: Record<NotifActiveKey, (v: boolean) => void> = {
    notifMatinActive:        setNotifMatinActive,
    notifMidiActive:         setNotifMidiActive,
    notifSoirActive:         setNotifSoirActive,
    notifConfirmationActive: setNotifConfirmationActive,
  };

  function applyNotifActive(key: NotifActiveKey, value: boolean) {
    NOTIF_ACTIVE_SETTERS[key](value);
    updateMe({ [key]: value }).catch((e: any) => {
      NOTIF_ACTIVE_SETTERS[key](!value); // revert on failure
      Alert.alert('Erreur', e.message);
    });
  }

  const CRITICAL_NOTIF_WARNINGS: Partial<Record<NotifActiveKey, { title: string; message: string }>> = {
    notifMatinActive: {
      title: 'Désactiver le rappel du matin ?',
      message: 'Le rappel du matin t\'annonce tes 3 priorités du jour. Sans lui, tu risques de perdre le fil. Es-tu sûr de vouloir le désactiver ?',
    },
    notifSoirActive: {
      title: 'Désactiver l\'annonce du soir ?',
      message: 'L\'annonce du soir te prépare tes priorités du lendemain. Sans elle, tu démarreras ta journée sans direction claire. Es-tu sûr de vouloir la désactiver ?',
    },
  };

  function toggleNotifActive(key: NotifActiveKey, value: boolean) {
    const criticalWarning = !value ? CRITICAL_NOTIF_WARNINGS[key] : undefined;
    if (criticalWarning) {
      Alert.alert(
        criticalWarning.title,
        criticalWarning.message,
        [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Désactiver quand même', style: 'destructive', onPress: () => applyToggleOff(key, value) },
        ],
      );
      return;
    }
    applyToggleOff(key, value);
  }

  function applyToggleOff(key: NotifActiveKey, value: boolean) {
    if (!value) {
      const current: Record<NotifActiveKey, boolean> = {
        notifMatinActive, notifMidiActive, notifSoirActive, notifConfirmationActive,
      };
      const allOff = (Object.keys(current) as NotifActiveKey[])
        .every(k => (k === key ? value : current[k]) === false);
      if (allOff) {
        Alert.alert(
          'Tout désactiver ?',
          'Sans aucun rappel actif, RedSignal ne pourra plus t\'aider à rester concentré sur tes réalisations. Es-tu sûr de vouloir tout désactiver ?',
          [
            { text: 'Annuler', style: 'cancel' },
            { text: 'Confirmer', style: 'destructive', onPress: () => applyNotifActive(key, value) },
          ],
        );
        return;
      }
    }
    applyNotifActive(key, value);
  }

  async function handleRestore() {
    setRestoring(true);
    try {
      const info = await restore();
      setCustomerInfo(info);
      const found = hasActivePremium(info);
      logEvent('restore', { found, platform: Platform.OS });
      if (found) {
        const { premium } = await syncSubscription().catch(() => ({ premium: null as any }));
        if (premium) setServer(premium);
        Alert.alert('Achats restaurés', 'Ton abonnement Premium est actif.');
      } else {
        Alert.alert('Aucun achat à restaurer', `Aucun abonnement actif n'a été trouvé pour ce compte ${STORE_NAME}.`);
      }
    } catch (e: any) {
      Alert.alert('Restauration impossible', e?.message ?? 'Réessaie plus tard.');
    } finally {
      setRestoring(false);
    }
  }

  function handleSignOut() {
    Alert.alert('Se déconnecter', 'Confirmer la déconnexion ?', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Se déconnecter',
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/(auth)/');
        },
      },
    ]);
  }

  // Double confirmation, puis suppression serveur. La session locale n'est
  // effacée qu'après succès : en cas d'erreur, l'utilisateur peut réessayer.
  // Si un abonnement store se renouvelle, avertissement préalable (handleDeleteAccount).
  function handleDeleteAccount() {
    if (storeSubscriptionRenews) {
      Alert.alert(
        'Ton abonnement reste actif',
        `Supprimer ton compte n'annule pas ton abonnement. Annule-le dans les réglages ${STORE_NAME} pour ne plus être facturé.`,
        [
          { text: 'Annuler', style: 'cancel' },
          { text: 'Gérer mon abonnement', onPress: () => { openManageSubscriptions(); } },
          { text: 'Continuer', style: 'destructive', onPress: askDeleteAccount },
        ],
      );
      return;
    }
    askDeleteAccount();
  }

  function askDeleteAccount() {
    Alert.alert(
      'Supprimer ton compte ?',
      'Toutes tes tâches, réalisations, priorités et préférences seront définitivement effacées.',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Continuer', style: 'destructive', onPress: confirmDeleteAccount },
      ],
    );
  }

  function confirmDeleteAccount() {
    Alert.alert(
      'Action irréversible',
      'Ton compte et toutes tes données seront supprimés. Confirmer la suppression ?',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Supprimer définitivement', style: 'destructive', onPress: performDeleteAccount },
      ],
    );
  }

  async function performDeleteAccount() {
    setDeletingAccount(true);
    try {
      await deleteAccount();
    } catch (e: any) {
      setDeletingAccount(false);
      Alert.alert('Erreur', `${e.message ?? 'Suppression impossible'}\n\nTon compte n'a pas été supprimé, tu peux réessayer.`);
      return;
    }
    await signOut({ skipServer: true });
    setDeletingAccount(false);
    router.replace('/(auth)/');
    Alert.alert('Compte supprimé', 'Ton compte et toutes tes données ont été supprimés.');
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

        {/* Mon abonnement */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Mon abonnement</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.subTitle}>{subStatus.title}</Text>
              {subStatus.detail && <Text style={styles.hint}>{subStatus.detail}</Text>}
            </View>
          </View>
          {!isPremium && (
            <TouchableOpacity style={styles.subBtn} onPress={() => openPaywall('settings')}>
              <Text style={styles.subBtnPrimary}>Découvrir Premium</Text>
            </TouchableOpacity>
          )}
          {entitlement && (
            <TouchableOpacity style={styles.subBtn} onPress={() => { openManageSubscriptions(); }}>
              <Text style={styles.subBtnText}>Gérer / annuler mon abonnement</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.subBtn} onPress={handleRestore} disabled={restoring}>
            {restoring
              ? <ActivityIndicator color="#6c63ff" />
              : <Text style={styles.subBtnText}>Restaurer mes achats</Text>}
          </TouchableOpacity>
        </View>

        {/* Réalisations */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Réalisations</Text>
          {profils.length === 0 ? (
            <View style={styles.row}>
              <Text style={styles.hint}>Aucune réalisation — capture des tâches pour en créer une plus tard.</Text>
            </View>
          ) : (
            profils.map(profil => (
              <View style={styles.objectifRow} key={profil.profilId}>
                <View style={styles.objectifRowMain}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>{profil.nom || profil.objectifEmotionnel || profil.profilId}</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => confirmDeleteProfil(profil)}
                    disabled={profilsLoading === profil.profilId}
                  >
                    {profilsLoading === profil.profilId
                      ? <ActivityIndicator color="#f87171" size="small" />
                      : <Text style={styles.deleteObjectifBtn}>Supprimer</Text>
                    }
                  </TouchableOpacity>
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
              <Text style={styles.addObjectifBtnText}>+ Ajouter une réalisation</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.row}>
              <Text style={styles.hint}>Maximum de 2 réalisations actives atteint</Text>
            </View>
          )}
        </View>

        {/* Notifications — en lecture seule sans Premium (rappels non envoyés côté serveur) */}
        {!isPremium && (
          <TouchableOpacity style={styles.lockedBanner} onPress={() => openPaywall('locked_feature')}>
            <Text style={styles.lockedBannerText}>🔒 Les rappels sont réservés à Premium. Découvrir Premium ›</Text>
          </TouchableOpacity>
        )}
        <View style={[styles.section, !isPremium && styles.sectionLocked]} pointerEvents={isPremium ? 'auto' : 'none'}>
          <Text style={styles.sectionTitle}>Notifications</Text>
          <View style={styles.row}>
            <Text style={styles.hint}>Active ou désactive chaque rappel individuellement, et ajuste son heure.</Text>
          </View>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Rappel du matin</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifMatin' ? null : 'heureNotifMatin')}>
              <Text style={styles.value}>{heureNotifMatin}</Text>
            </TouchableOpacity>
            <Switch
              value={notifMatinActive}
              onValueChange={v => toggleNotifActive('notifMatinActive', v)}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
              style={styles.notifSwitch}
            />
          </View>
          {openPicker === 'heureNotifMatin' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifMatin)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifMatin', e, d)}
            />
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Annonce du soir</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifSoir' ? null : 'heureNotifSoir')}>
              <Text style={styles.value}>{heureNotifSoir}</Text>
            </TouchableOpacity>
            <Switch
              value={notifSoirActive}
              onValueChange={v => toggleNotifActive('notifSoirActive', v)}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
              style={styles.notifSwitch}
            />
          </View>
          {openPicker === 'heureNotifSoir' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifSoir)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifSoir', e, d)}
            />
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Confirmation de fin de journée</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifConfirmation' ? null : 'heureNotifConfirmation')}>
              <Text style={styles.value}>{heureNotifConfirmation}</Text>
            </TouchableOpacity>
            <Switch
              value={notifConfirmationActive}
              onValueChange={v => toggleNotifActive('notifConfirmationActive', v)}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
              style={styles.notifSwitch}
            />
          </View>
          {openPicker === 'heureNotifConfirmation' && (
            <DateTimePicker
              value={hhmmToDate(heureNotifConfirmation)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifConfirmation', e, d)}
            />
          )}
          {!notifConfirmationActive && (
            <View style={styles.row}>
              <Text style={styles.hint}>Tu ne recevras plus ce rappel</Text>
            </View>
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Rappel du signal critique (midi)</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureRappelSignal' ? null : 'heureRappelSignal')}>
              <Text style={styles.value}>{heureRappelSignal}</Text>
            </TouchableOpacity>
            <Switch
              value={notifMidiActive}
              onValueChange={v => toggleNotifActive('notifMidiActive', v)}
              trackColor={{ false: '#2d2d4e', true: '#6c63ff' }}
              thumbColor="#fff"
              style={styles.notifSwitch}
            />
          </View>
          {openPicker === 'heureRappelSignal' && (
            <DateTimePicker
              value={hhmmToDate(heureRappelSignal)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureRappelSignal', e, d)}
            />
          )}
          {!notifMidiActive && (
            <View style={styles.row}>
              <Text style={styles.hint}>Tu ne recevras plus ce rappel</Text>
            </View>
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
            <Text style={styles.value}>{Constants.expoConfig?.version ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>User ID</Text>
            <Text style={[styles.value, styles.mono]} numberOfLines={1} ellipsizeMode="middle">
              {user?.userId ?? '—'}
            </Text>
          </View>
        </View>

        {/* Sign out */}
        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut} disabled={deletingAccount}>
          <Text style={styles.signOutText}>Se déconnecter</Text>
        </TouchableOpacity>

        {/* Delete account — en bas, volontairement discret */}
        <TouchableOpacity
          style={styles.deleteAccountBtn}
          onPress={handleDeleteAccount}
          disabled={deletingAccount}
          accessibilityRole="button"
        >
          {deletingAccount
            ? <ActivityIndicator color="#f87171" />
            : <Text style={styles.deleteAccountText}>Supprimer mon compte</Text>}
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
            <Text style={styles.modalTitle}>Ajouter une réalisation</Text>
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
  deleteObjectifBtn: { color: '#f87171', fontSize: 13, fontWeight: '600' },
  notifSwitch: { marginLeft: 12 },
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
  subTitle:      { color: '#fff', fontSize: 16, fontWeight: '600' },
  subBtn:        { paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: '#2d2d4e', alignItems: 'flex-start' },
  subBtnText:    { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  subBtnPrimary: { color: '#a5a0ff', fontSize: 15, fontWeight: '800' },
  sectionLocked: { opacity: 0.45 },
  lockedBanner:  { backgroundColor: '#2e1065', borderRadius: 12, padding: 12, marginBottom: 8 },
  lockedBannerText: { color: '#ddd6fe', fontSize: 14 },
  deleteAccountBtn: { alignItems: 'center', paddingVertical: 18, marginTop: 24 },
  deleteAccountText: { color: '#f87171', fontSize: 14, textDecorationLine: 'underline' },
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
