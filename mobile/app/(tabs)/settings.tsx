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
import { fetchMe, updateMe, deleteAccount, logEvent, syncSubscription, updateTimezone } from '../../lib/api';
import { getDeviceTimezone, timezoneLabel, type TimezoneSource } from '../../lib/timezone';
import TimezonePicker from '../../components/TimezonePicker';
import { usePremium } from '../../lib/premium';
import { hasActivePremium, openManageSubscriptions, premiumEntitlement, restore, STORE_NAME } from '../../lib/purchases';
import { subscriptionStatusLabel } from '../../lib/paywallText';
import RealisationsSection from '../../components/RealisationsSection';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, locale, type Language } from '../../i18n';
import { formatTime } from '../../i18n/format';
import { chooseLanguage } from '../../lib/languageSync';

const E164_RE = /^\+[1-9]\d{7,14}$/;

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
  const { user, signOut, updateUser } = useAuth();
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const { isPremium, customerInfo, server, setCustomerInfo, setServer, openPaywall, refresh: refreshPremium } = usePremium();
  const [restoring, setRestoring] = useState(false);
  const entitlement = premiumEntitlement(customerInfo);
  const subStatus   = subscriptionStatusLabel(entitlement, server, lang);
  // Abonnement store qui se renouvelle : la suppression du compte ne l'annule pas.
  const storeSubscriptionRenews = !!entitlement?.isActive && entitlement.willRenew;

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
  const [deletingAccount,        setDeletingAccount]        = useState(false);
  const [tzSource,               setTzSource]               = useState<TimezoneSource>('auto');
  const [tzPickerOpen,           setTzPickerOpen]           = useState(false);

  useFocusEffect(useCallback(() => {
    refreshPremium();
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
      setTzSource(me.timezoneSource === 'manual' ? 'manual' : 'auto');
      if (me.timezone && me.timezone !== user?.timezone) updateUser({ timezone: me.timezone }).catch(() => {});
    }).catch(() => {});
  }, []));

  async function saveTimezone(tz: string, source: TimezoneSource, reset = false) {
    setTzPickerOpen(false);
    try {
      const res = await updateTimezone(tz, source, reset);
      setTzSource(res.timezoneSource);
      await updateUser({ timezone: res.timezone });
    } catch (e: any) {
      Alert.alert(t('settings.timezone'), t('settings.tzSaveFailed'));
    }
  }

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
      Alert.alert(t('settings.invalidPhone'), t('settings.phoneFormat'));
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
      Alert.alert(t('settings.saved'), t('settings.scheduleSaved'));
    } catch (e: any) {
      Alert.alert(t('common.error'), e.message);
    } finally {
      setSavingSchedule(false);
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
      Alert.alert(t('common.error'), e.message);
    });
  }

  const CRITICAL_NOTIF_WARNINGS: Partial<Record<NotifActiveKey, { title: string; message: string }>> = {
    notifMatinActive: { title: t('settings.warnMorningTitle'), message: t('settings.warnMorningBody') },
    notifSoirActive:  { title: t('settings.warnEveningTitle'), message: t('settings.warnEveningBody') },
  };

  function toggleNotifActive(key: NotifActiveKey, value: boolean) {
    const criticalWarning = !value ? CRITICAL_NOTIF_WARNINGS[key] : undefined;
    if (criticalWarning) {
      Alert.alert(
        criticalWarning.title,
        criticalWarning.message,
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('settings.disableAnyway'), style: 'destructive', onPress: () => applyToggleOff(key, value) },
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
          t('settings.allOffTitle'),
          t('settings.allOffBody'),
          [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('common.confirm'), style: 'destructive', onPress: () => applyNotifActive(key, value) },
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
        Alert.alert(t('settings.restored'), t('settings.restoredBody'));
      } else {
        Alert.alert(t('settings.nothingToRestore'), t('settings.nothingToRestoreBody', { store: STORE_NAME }));
      }
    } catch (e: any) {
      Alert.alert(t('settings.restoreFailed'), e?.message ?? t('settings.tryLater'));
    } finally {
      setRestoring(false);
    }
  }

  function handleSignOut() {
    Alert.alert(t('settings.signOut'), t('settings.signOutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('settings.signOut'),
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/(auth)');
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
        t('settings.subStillActive'),
        t('settings.subStillActiveBody', { store: STORE_NAME }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('settings.manageSub'), onPress: () => { openManageSubscriptions(); } },
          { text: t('common.continue'), style: 'destructive', onPress: askDeleteAccount },
        ],
      );
      return;
    }
    askDeleteAccount();
  }

  function askDeleteAccount() {
    Alert.alert(
      t('settings.deleteTitle'),
      t('settings.deleteBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.continue'), style: 'destructive', onPress: confirmDeleteAccount },
      ],
    );
  }

  function confirmDeleteAccount() {
    Alert.alert(
      t('settings.irreversible'),
      t('settings.irreversibleBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('settings.deleteForever'), style: 'destructive', onPress: performDeleteAccount },
      ],
    );
  }

  async function performDeleteAccount() {
    setDeletingAccount(true);
    try {
      await deleteAccount();
    } catch (e: any) {
      setDeletingAccount(false);
      Alert.alert(t('common.error'), t('settings.deleteNotDone', { error: e.message ?? t('settings.deleteFailed') }));
      return;
    }
    await signOut({ skipServer: true });
    setDeletingAccount(false);
    router.replace('/(auth)');
    Alert.alert(t('settings.deleted'), t('settings.deletedBody'));
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.header}>{t('settings.title')}</Text>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>

        {/* Profile */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.profile')}</Text>
          <View style={styles.row}>
            <Text style={styles.label}>{t('settings.email')}</Text>
            <Text style={styles.value}>{user?.email ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>{t('settings.firstName')}</Text>
            <Text style={styles.value}>{user?.prenom ?? '—'}</Text>
          </View>
          <TouchableOpacity style={styles.row} onPress={() => setLangPickerOpen(true)} accessibilityRole="button" accessibilityHint={t('settings.languageHint')}>
            <Text style={styles.label}>{t('settings.language')}</Text>
            <Text style={styles.value}>{t(`common.languages.${lang}`)} ›</Text>
          </TouchableOpacity>
          <Modal visible={langPickerOpen} transparent animationType="fade" onRequestClose={() => setLangPickerOpen(false)}>
            <TouchableOpacity style={styles.langOverlay} activeOpacity={1} onPress={() => setLangPickerOpen(false)}>
              <View style={styles.langModal}>
                <Text style={styles.langTitle}>{t('settings.language')}</Text>
                {LANGUAGES.map(l => (
                  <TouchableOpacity
                    key={l}
                    style={styles.langRow}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: l === lang }}
                    onPress={() => { setLangPickerOpen(false); if (l !== lang) chooseLanguage(l, true); }}
                  >
                    <Text style={[styles.langText, l === lang && styles.langSelected]}>
                      {t(`common.languages.${l}`)}{l === lang ? '  ✓' : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </TouchableOpacity>
          </Modal>
          <TouchableOpacity style={styles.row} onPress={() => setTzPickerOpen(true)} accessibilityRole="button" accessibilityHint={t('settings.timezoneHint')}>
            <Text style={styles.label}>{t('settings.timezone')}</Text>
            <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
              <Text style={styles.value}>{timezoneLabel(user?.timezone, lang)}</Text>
              <Text style={styles.hint}>{tzSource === 'manual' ? t('settings.tzManual') : t('settings.tzAuto')}</Text>
            </View>
          </TouchableOpacity>
          <TimezonePicker
            visible={tzPickerOpen}
            current={user?.timezone ?? null}
            source={tzSource}
            onPick={tz => saveTimezone(tz, 'manual')}
            onAuto={() => { const d = getDeviceTimezone(); if (d) saveTimezone(d, 'auto', true); }}
            onClose={() => setTzPickerOpen(false)}
          />
        </View>

        {/* Mon abonnement */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.subscription')}</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.subTitle}>{subStatus.title}</Text>
              {subStatus.detail && <Text style={styles.hint}>{subStatus.detail}</Text>}
            </View>
          </View>
          {!isPremium && (
            <TouchableOpacity style={styles.subBtn} onPress={() => openPaywall('settings')}>
              <Text style={styles.subBtnPrimary}>{t('settings.discoverPremium')}</Text>
            </TouchableOpacity>
          )}
          {entitlement && (
            <TouchableOpacity style={styles.subBtn} onPress={() => { openManageSubscriptions(); }}>
              <Text style={styles.subBtnText}>{t('settings.manageCancel')}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.subBtn} onPress={handleRestore} disabled={restoring}>
            {restoring
              ? <ActivityIndicator color="#6c63ff" />
              : <Text style={styles.subBtnText}>{t('settings.restore')}</Text>}
          </TouchableOpacity>
        </View>

        {/* Réalisations (1.5.0) */}
        <RealisationsSection />

        {/* Notifications — en lecture seule sans Premium (rappels non envoyés côté serveur) */}
        {!isPremium && (
          <TouchableOpacity style={styles.lockedBanner} onPress={() => openPaywall('locked_feature')}>
            <Text style={styles.lockedBannerText}>{t('settings.lockedBanner')}</Text>
          </TouchableOpacity>
        )}
        <View style={[styles.section, !isPremium && styles.sectionLocked]} pointerEvents={isPremium ? 'auto' : 'none'}>
          <Text style={styles.sectionTitle}>{t('settings.notifications')}</Text>
          <View style={styles.row}>
            <Text style={styles.hint}>{t('settings.notifHint')}</Text>
          </View>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('settings.morning')}</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifMatin' ? null : 'heureNotifMatin')}>
              <Text style={styles.value}>{formatTime(heureNotifMatin)}</Text>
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
              locale={locale()}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifMatin', e, d)}
            />
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('settings.evening')}</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifSoir' ? null : 'heureNotifSoir')}>
              <Text style={styles.value}>{formatTime(heureNotifSoir)}</Text>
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
              locale={locale()}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifSoir', e, d)}
            />
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('settings.ritual')}</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureNotifConfirmation' ? null : 'heureNotifConfirmation')}>
              <Text style={styles.value}>{formatTime(heureNotifConfirmation)}</Text>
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
              locale={locale()}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureNotifConfirmation', e, d)}
            />
          )}
          {!notifConfirmationActive && (
            <View style={styles.row}>
              <Text style={styles.hint}>{t('settings.noLonger')}</Text>
            </View>
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('settings.midday')}</Text>
            </View>
            <TouchableOpacity onPress={() => setOpenPicker(openPicker === 'heureRappelSignal' ? null : 'heureRappelSignal')}>
              <Text style={styles.value}>{formatTime(heureRappelSignal)}</Text>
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
              locale={locale()}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(e, d) => onPickTime('heureRappelSignal', e, d)}
            />
          )}
          {!notifMidiActive && (
            <View style={styles.row}>
              <Text style={styles.hint}>{t('settings.noLonger')}</Text>
            </View>
          )}

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('settings.phone')}</Text>
              <Text style={styles.hint}>{t('settings.phoneHint')}</Text>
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
            <Text style={styles.saveBtnText}>{savingSchedule ? t('common.saving') : t('common.save')}</Text>
          </TouchableOpacity>
        </View>

        {/* Info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.system')}</Text>
          <View style={styles.row}>
            <Text style={styles.label}>{t('settings.version')}</Text>
            <Text style={styles.value}>{Constants.expoConfig?.version ?? '—'}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>{t('settings.userId')}</Text>
            <Text style={[styles.value, styles.mono]} numberOfLines={1} ellipsizeMode="middle">
              {user?.userId ?? '—'}
            </Text>
          </View>
        </View>

        {/* Sign out */}
        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut} disabled={deletingAccount}>
          <Text style={styles.signOutText}>{t('settings.signOut')}</Text>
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
            : <Text style={styles.deleteAccountText}>{t('settings.deleteAccount')}</Text>}
        </TouchableOpacity>

      </ScrollView>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  langOverlay:  { flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 32 },
  langModal:    { backgroundColor: '#16213e', borderRadius: 16, padding: 20 },
  langTitle:    { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 8 },
  langRow:      { paddingVertical: 14 },
  langText:     { color: '#ccc', fontSize: 17 },
  langSelected: { color: '#fff', fontWeight: '700' },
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
