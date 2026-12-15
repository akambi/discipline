import { Linking, Platform } from 'react-native';
import i18n from '../i18n';
import Purchases, {
  CustomerInfo, PurchasesEntitlementInfo, PurchasesOffering, PurchasesPackage,
  INTRO_ELIGIBILITY_STATUS, LOG_LEVEL, PURCHASES_ERROR_CODE,
} from 'react-native-purchases';

// Accès RevenueCat. Les clés publiques SDK viennent des variables EAS
// (EXPO_PUBLIC_REVENUECAT_IOS_KEY / _ANDROID_KEY) : rien en dur dans le repo.
// Sans clé (ex. build de dev non configuré), l'app fonctionne : le paywall
// affiche « Offres indisponibles » et seul l'accès offert (serveur) compte.

export const ENTITLEMENT_ID = 'premium';

const API_KEY = Platform.select({
  ios:     process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY,
  android: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY,
  default: undefined,
});

let configured = false;

export function isPurchasesAvailable(): boolean {
  return configured;
}

export function configurePurchases(): boolean {
  if (configured) return true;
  if (!API_KEY || Platform.OS === 'web') return false;
  try {
    if (__DEV__) Purchases.setLogLevel(LOG_LEVEL.INFO);
    Purchases.configure({ apiKey: API_KEY });
    configured = true;
  } catch (e) {
    console.warn('RevenueCat configure:', e);
  }
  return configured;
}

/** Associe les achats à l'identifiant interne (app_user_id = userId). */
export async function purchasesLogIn(userId: string): Promise<CustomerInfo | null> {
  if (!configurePurchases()) return null;
  try {
    const { customerInfo } = await Purchases.logIn(userId);
    return customerInfo;
  } catch (e) {
    console.warn('RevenueCat logIn:', e);
    return null;
  }
}

export async function purchasesLogOut(): Promise<void> {
  if (!configured) return;
  try {
    if (!(await Purchases.isAnonymous())) await Purchases.logOut();
  } catch (e) {
    console.warn('RevenueCat logOut:', e);
  }
}

export async function getCustomerInfo(): Promise<CustomerInfo | null> {
  if (!configured) return null;
  try { return await Purchases.getCustomerInfo(); } catch { return null; }
}

export function premiumEntitlement(info: CustomerInfo | null): PurchasesEntitlementInfo | null {
  return info?.entitlements.all[ENTITLEMENT_ID] ?? null;
}

export function hasActivePremium(info: CustomerInfo | null): boolean {
  return !!info?.entitlements.active[ENTITLEMENT_ID];
}

export function addCustomerInfoListener(cb: (info: CustomerInfo) => void): () => void {
  if (!configured) return () => {};
  Purchases.addCustomerInfoUpdateListener(cb);
  return () => { Purchases.removeCustomerInfoUpdateListener(cb); };
}

export interface PaywallOffer {
  annual: PurchasesPackage | null;
  monthly: PurchasesPackage | null;
  /** Éligibilité à l'essai par identifiant produit (iOS) ; null = inconnue. */
  trialEligible: Record<string, boolean | null>;
}

export async function loadOffer(): Promise<PaywallOffer | null> {
  if (!configurePurchases()) return null;
  const offerings = await Purchases.getOfferings();
  const current: PurchasesOffering | null = offerings.current;
  if (!current) return null;
  const annual  = current.annual  ?? current.availablePackages.find(p => p.product.identifier.includes('annual'))  ?? null;
  const monthly = current.monthly ?? current.availablePackages.find(p => p.product.identifier.includes('monthly')) ?? null;
  if (!annual && !monthly) return null;

  const trialEligible: Record<string, boolean | null> = {};
  const ids = [annual, monthly].filter(Boolean).map(p => p!.product.identifier);
  if (Platform.OS === 'ios' && ids.length > 0) {
    try {
      const res = await Purchases.checkTrialOrIntroductoryPriceEligibility(ids);
      for (const id of ids) {
        const status = res[id]?.status;
        trialEligible[id] =
          status === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE ? true
          : status === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_INELIGIBLE
            || status === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS ? false
          : null;
      }
    } catch {
      for (const id of ids) trialEligible[id] = null;
    }
  }
  return { annual, monthly, trialEligible };
}

export type PurchaseOutcome = { status: 'success'; info: CustomerInfo } | { status: 'cancelled' } | { status: 'error'; message: string };

export async function buy(pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return { status: 'success', info: customerInfo };
  } catch (e: any) {
    if (e?.userCancelled || e?.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return { status: 'cancelled' };
    return { status: 'error', message: e?.message ?? i18n.t('paywall.buyFailed') };
  }
}

export async function restore(): Promise<CustomerInfo> {
  return Purchases.restorePurchases();
}

const MANAGE_URL = Platform.select({
  ios:     'https://apps.apple.com/account/subscriptions',
  android: 'https://play.google.com/store/account/subscriptions',
  default: 'https://apps.apple.com/account/subscriptions',
})!;

/** Écran de gestion/annulation de l'abonnement (store), avec repli sur l'URL. */
export async function openManageSubscriptions(): Promise<void> {
  if (configured) {
    try { await Purchases.showManageSubscriptions(); return; } catch { /* repli */ }
  }
  await Linking.openURL(MANAGE_URL);
}

export const STORE_NAME = Platform.OS === 'android' ? 'Google Play' : 'Apple';
