import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import type { CustomerInfo } from 'react-native-purchases';
import { useAuth } from './auth';
import { fetchMe, ServerPremium, setPremiumRequiredHandler } from './api';
import {
  addCustomerInfoListener, configurePurchases, getCustomerInfo, hasActivePremium,
  premiumEntitlement, purchasesLogIn, purchasesLogOut,
} from './purchases';

// Accès Premium côté app = entitlement RevenueCat « premium » actif
// OU accès reconnu par le serveur (accès offert permanent ou à durée limitée
// — codes partenaires —, ou abonnement déjà enregistré par le webhook / la
// sync). La règle n'est pas recalculée ici : le serveur fait foi (premium.js).

export type PaywallSource = 'onboarding' | 'launch' | 'locked_feature' | 'settings' | 'expiration';

interface PremiumContextType {
  isPremium: boolean;
  /** false tant que le premier chargement (SDK + serveur) n'est pas terminé. */
  ready: boolean;
  customerInfo: CustomerInfo | null;
  server: ServerPremium | null;
  refresh: () => Promise<void>;
  setCustomerInfo: (info: CustomerInfo) => void;
  setServer: (p: ServerPremium) => void;
  openPaywall: (source: PaywallSource) => void;
  /** Le paywall a déjà été montré pendant ce lancement de l'app. */
  paywallShownThisLaunch: () => boolean;
  markPaywallShown: () => void;
}

const PremiumContext = createContext<PremiumContextType | null>(null);

const STARTUP_TIMEOUT_MS = 8000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>(resolve => setTimeout(() => resolve(null), ms))]);
}

export function PremiumProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null);
  const [server,       setServer]       = useState<ServerPremium | null>(null);
  const [ready,        setReady]        = useState(false);
  const shownThisLaunch = useRef(false);
  const paywallOpen     = useRef(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    const [info, me] = await Promise.all([
      getCustomerInfo(),
      fetchMe().catch(() => null),
    ]);
    if (info) setCustomerInfo(info);
    if (me?.premium) setServer(me.premium);
  }, [user]);

  // Connexion / déconnexion : on rattache (ou détache) les achats RevenueCat
  // à l'identifiant interne, puis on charge l'état initial.
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setCustomerInfo(null);
    setServer(null);

    if (!user) {
      purchasesLogOut();
      setReady(true);
      return;
    }

    configurePurchases();
    (async () => {
      // Délai maximal : sans réseau, on ne bloque pas l'app sur un chargement infini
      // (les données arrivent ensuite via le listener ou refresh()).
      const [info, me] = await Promise.all([
        withTimeout(purchasesLogIn(user.userId), STARTUP_TIMEOUT_MS),
        withTimeout(fetchMe().catch(() => null), STARTUP_TIMEOUT_MS),
      ]);
      if (cancelled) return;
      if (info) setCustomerInfo(info);
      if (me?.premium) setServer(me.premium);
      setReady(true);
    })();

    const unsubscribe = addCustomerInfoListener(info => { if (!cancelled) setCustomerInfo(info); });
    return () => { cancelled = true; unsubscribe(); };
  }, [user?.userId]);

  const openPaywall = useCallback((source: PaywallSource) => {
    if (paywallOpen.current) return;
    paywallOpen.current = true;
    setTimeout(() => { paywallOpen.current = false; }, 1500);
    router.push({ pathname: '/paywall', params: { source } });
  }, []);

  // Toute réponse 402 du serveur ouvre le paywall.
  useEffect(() => {
    setPremiumRequiredHandler(() => openPaywall('locked_feature'));
    return () => setPremiumRequiredHandler(null);
  }, [openPaywall]);

  const isPremium = hasActivePremium(customerInfo) || server?.actif === true;

  return (
    <PremiumContext.Provider value={{
      isPremium,
      ready,
      customerInfo,
      server,
      refresh,
      setCustomerInfo,
      setServer,
      openPaywall,
      paywallShownThisLaunch: () => shownThisLaunch.current,
      markPaywallShown: () => { shownThisLaunch.current = true; },
    }}>
      {children}
    </PremiumContext.Provider>
  );
}

export function usePremium() {
  const ctx = useContext(PremiumContext);
  if (!ctx) throw new Error('usePremium must be used inside PremiumProvider');
  return ctx;
}

export { premiumEntitlement };
