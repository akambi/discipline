import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, ScrollView, Linking, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import type { PurchasesPackage } from 'react-native-purchases';
import { logEvent, syncSubscription } from '../lib/api';
import { PaywallSource, usePremium } from '../lib/premium';
import { buy, hasActivePremium, loadOffer, PaywallOffer, restore, STORE_NAME } from '../lib/purchases';
import { annualSavingsPercent, ctaLabel, PlanKind, termsLine, trialOf, TrialInfo } from '../lib/paywallText';
import { useTranslation } from 'react-i18next';
import type { Language } from '../i18n';

const EULA_URL    = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? 'https://pilotage.akambi.com/confidentialite';

/** Page de confidentialité dans la langue de l'app (?lang=en, 1.6.0). */
function privacyUrl(lang: Language) {
  return lang === 'en' ? `${PRIVACY_URL}${PRIVACY_URL.includes('?') ? '&' : '?'}lang=en` : PRIVACY_URL;
}

// paywall.benefits.0 … 3 (i18n).
const BENEFITS = ['0', '1', '2', '3'] as const;

type LoadState = 'loading' | 'ready' | 'error';

export default function PaywallScreen() {
  const { source = 'settings' } = useLocalSearchParams<{ source?: PaywallSource }>();
  const { setCustomerInfo, setServer, markPaywallShown } = usePremium();
  const [state,    setState]    = useState<LoadState>('loading');
  const [offer,    setOffer]    = useState<PaywallOffer | null>(null);
  const [selected, setSelected] = useState<PlanKind>('annual');
  const [busy,     setBusy]     = useState<'buy' | 'restore' | null>(null);
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;

  const load = useCallback(async () => {
    setState('loading');
    try {
      const o = await loadOffer();
      if (!o) { setState('error'); return; }
      setOffer(o);
      setSelected(o.annual ? 'annual' : 'monthly');
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    markPaywallShown();
    logEvent('paywall_viewed', { source, platform: Platform.OS });
    load();
  }, []);

  // Fermeture : jamais d'impasse — retour à l'app (mode limité si non premium).
  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }

  async function afterEntitlement() {
    // Le webhook arrive en quelques secondes ; la sync rend le serveur à jour tout de suite.
    try {
      const { premium } = await syncSubscription();
      setServer(premium);
    } catch { /* le webhook prendra le relais */ }
    close();
  }

  const pkgOf = (kind: PlanKind): PurchasesPackage | null => (kind === 'annual' ? offer?.annual : offer?.monthly) ?? null;
  const trialFor = (pkg: PurchasesPackage | null): TrialInfo | null =>
    pkg ? trialOf(pkg.product, offer?.trialEligible[pkg.product.identifier] ?? null) : null;

  async function handleBuy() {
    const pkg = pkgOf(selected);
    if (!pkg || busy) return;
    setBusy('buy');
    const res = await buy(pkg);
    if (res.status === 'success') {
      setCustomerInfo(res.info);
      if (hasActivePremium(res.info)) {
        await afterEntitlement();
      } else {
        Alert.alert(t('paywall.pendingTitle'), t('paywall.pendingBody'));
      }
    } else if (res.status === 'error') {
      Alert.alert(t('paywall.buyFailed'), res.message);
    }
    setBusy(null);
  }

  async function handleRestore() {
    if (busy) return;
    setBusy('restore');
    try {
      const info = await restore();
      setCustomerInfo(info);
      const found = hasActivePremium(info);
      logEvent('restore', { found, platform: Platform.OS });
      if (found) {
        Alert.alert(t('settings.restored'), t('settings.restoredBody'));
        await afterEntitlement();
      } else {
        Alert.alert(t('settings.nothingToRestore'), t('settings.nothingToRestoreBody', { store: STORE_NAME }));
      }
    } catch (e: any) {
      Alert.alert(t('settings.restoreFailed'), e?.message ?? t('settings.tryLater'));
    } finally {
      setBusy(null);
    }
  }

  const annual   = offer?.annual ?? null;
  const monthly  = offer?.monthly ?? null;
  const savings  = annualSavingsPercent(annual?.product ?? null, monthly?.product ?? null);
  const selPkg   = pkgOf(selected);
  const selTrial = trialFor(selPkg);

  function renderPlan(kind: PlanKind, pkg: PurchasesPackage | null) {
    if (!pkg) return null;
    const active = selected === kind;
    const trial  = trialFor(pkg);
    return (
      <TouchableOpacity
        key={kind}
        style={[styles.plan, active && styles.planActive]}
        onPress={() => setSelected(kind)}
        accessibilityRole="radio"
        accessibilityState={{ selected: active }}
      >
        <View style={styles.planHeader}>
          <Text style={styles.planTitle}>{kind === 'annual' ? t('paywall.annual') : t('paywall.monthly')}</Text>
          {kind === 'annual' && <Text style={styles.recommended}>{t('paywall.recommended')}</Text>}
          {kind === 'annual' && savings !== null && <Text style={styles.savings}>{t('paywall.save', { percent: savings })}</Text>}
        </View>
        <Text style={styles.planPrice}>
          {pkg.product.priceString} <Text style={styles.planPeriod}>/ {kind === 'annual' ? t('paywall.perYear') : t('paywall.perMonth')}</Text>
        </Text>
        {kind === 'annual' && pkg.product.pricePerMonthString && (
          <Text style={styles.planSub}>{t('paywall.perMonthEquiv', { price: pkg.product.pricePerMonthString })}</Text>
        )}
        <Text style={styles.planTerms}>{termsLine(kind, pkg.product, trial, lang)}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={close} accessibilityLabel={t('common.close')} hitSlop={16} disabled={!!busy}>
          <Text style={styles.close}>✕</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>RedSignal Premium</Text>
        <Text style={styles.subtitle}>{t('paywall.subtitle')}</Text>

        <View style={styles.benefits}>
          {BENEFITS.map(b => <Text key={b} style={styles.benefit}>{t(`paywall.benefits.${b}`)}</Text>)}
        </View>

        {state === 'loading' && <ActivityIndicator color="#6c63ff" style={{ marginVertical: 40 }} />}

        {state === 'error' && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{t('paywall.unavailable')}</Text>
            <TouchableOpacity style={styles.secondaryBtn} onPress={load}>
              <Text style={styles.secondaryBtnText}>{t('common.retry')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {state === 'ready' && (
          <>
            {renderPlan('annual', annual)}
            {renderPlan('monthly', monthly)}

            <TouchableOpacity
              style={[styles.cta, (!selPkg || !!busy) && styles.ctaDisabled]}
              onPress={handleBuy}
              disabled={!selPkg || !!busy}
            >
              {busy === 'buy'
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.ctaText}>{ctaLabel(selTrial, lang)}</Text>}
            </TouchableOpacity>

            {selPkg && (
              <Text style={styles.legal}>
                {termsLine(selected, selPkg.product, selTrial, lang)}{' '}
                {selTrial
                  ? t('paywall.chargedAfterTrial', { store: STORE_NAME })
                  : t('paywall.chargedNow', { store: STORE_NAME })}{' '}
                {t('paywall.renewal', { store: STORE_NAME })}
              </Text>
            )}
          </>
        )}

        <TouchableOpacity style={styles.restoreBtn} onPress={handleRestore} disabled={!!busy || state === 'loading'}>
          {busy === 'restore'
            ? <ActivityIndicator color="#6c63ff" />
            : <Text style={styles.restoreText}>{t('settings.restore')}</Text>}
        </TouchableOpacity>

        <View style={styles.links}>
          <Text style={styles.link} onPress={() => Linking.openURL(EULA_URL)}>{t('paywall.terms')}</Text>
          <Text style={styles.linkSep}>·</Text>
          <Text style={styles.link} onPress={() => Linking.openURL(privacyUrl(lang))}>{t('paywall.privacy')}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  topBar:    { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 20, paddingTop: 8 },
  close:     { color: '#888', fontSize: 24, padding: 4 },
  content:   { paddingHorizontal: 24, paddingBottom: 40 },
  title:     { color: '#fff', fontSize: 30, fontWeight: '800', textAlign: 'center', marginTop: 4 },
  subtitle:  { color: '#aaa', fontSize: 16, textAlign: 'center', marginTop: 8, marginBottom: 24 },
  benefits:  { marginBottom: 24, gap: 10 },
  benefit:   { color: '#ddd', fontSize: 16, lineHeight: 22 },
  plan: {
    backgroundColor: '#16213e', borderRadius: 16, padding: 16, marginBottom: 12,
    borderWidth: 2, borderColor: '#2d2d4e',
  },
  planActive:  { borderColor: '#6c63ff' },
  planHeader:  { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 },
  planTitle:   { color: '#fff', fontSize: 18, fontWeight: '700' },
  recommended: { color: '#fff', backgroundColor: '#6c63ff', fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  savings:     { color: '#4ade80', fontSize: 13, fontWeight: '700' },
  planPrice:   { color: '#fff', fontSize: 22, fontWeight: '800' },
  planPeriod:  { color: '#aaa', fontSize: 15, fontWeight: '400' },
  planSub:     { color: '#aaa', fontSize: 13, marginTop: 2 },
  planTerms:   { color: '#bbb', fontSize: 13, marginTop: 8, lineHeight: 18 },
  cta: {
    backgroundColor: '#6c63ff', borderRadius: 14, padding: 18, alignItems: 'center', marginTop: 8,
  },
  ctaDisabled: { opacity: 0.5 },
  ctaText:     { color: '#fff', fontSize: 18, fontWeight: '800' },
  legal:       { color: '#888', fontSize: 12, lineHeight: 17, marginTop: 14, textAlign: 'center' },
  errorBox:    { alignItems: 'center', marginVertical: 24 },
  errorText:   { color: '#f87171', fontSize: 15, textAlign: 'center', marginBottom: 16 },
  secondaryBtn: { borderWidth: 1, borderColor: '#6c63ff', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 },
  secondaryBtnText: { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  restoreBtn:  { alignItems: 'center', paddingVertical: 16, marginTop: 8 },
  restoreText: { color: '#6c63ff', fontSize: 15, fontWeight: '600' },
  links:       { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  link:        { color: '#8b85ff', fontSize: 13, textDecorationLine: 'underline' },
  linkSep:     { color: '#555' },
});
