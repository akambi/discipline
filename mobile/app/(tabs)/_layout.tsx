import { Tabs, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../lib/auth';
import { usePremium } from '../../lib/premium';
import { useProfilNames } from '../../lib/profils';
import { fetchMe } from '../../lib/api';
import { useTranslation } from 'react-i18next';
import { adoptServerLanguage } from '../../lib/languageSync';
import { markOnboardingResumeDone, onboardingResumeDone, onboardingRoute } from '../../lib/onboarding';

const EXPIRATION_PAYWALL_MS = 7 * 86400 * 1000;

export default function TabsLayout() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { isPremium, ready, server, openPaywall, paywallShownThisLaunch, markPaywallShown } = usePremium();
  const { loaded: profilsLoaded, count: profilCount } = useProfilNames();
  // 1.5.0 : onboarding non terminé (app fermée en cours) → reprise, une fois par lancement.
  const [onboardingChecked, setOnboardingChecked] = useState(onboardingResumeDone());

  useEffect(() => {
    if (!user || onboardingChecked) return;
    let cancelled = false;
    fetchMe()
      .then(async me => {
        // 1.6.0 : langue changée sur un autre appareil, ou choix en attente d'envoi.
        await adoptServerLanguage(me.language).catch(() => {});
        const route = await onboardingRoute(me.onboardingStep);
        if (cancelled) return;
        markOnboardingResumeDone();
        if (route) router.replace(route);
        else setOnboardingChecked(true);
      })
      .catch(() => { if (!cancelled) setOnboardingChecked(true); });
    return () => { cancelled = true; };
  }, [user?.userId, onboardingChecked]);

  // Utilisateur non premium qui a déjà au moins une réalisation (y compris les
  // utilisateurs existants qui passent en 1.2) : paywall au plus une fois par
  // lancement. Sans réalisation, pas de paywall automatique (il viendra à la
  // création de la première, ou via un écran verrouillé).
  // Fin récente d'un accès offert (codes partenaires) : paywall même sans
  // réalisation, avec source = 'expiration'.
  useEffect(() => {
    if (!user || !ready || !profilsLoaded || isPremium || !onboardingChecked) return;
    if (paywallShownThisLaunch()) return;
    const expiredAt = Date.parse(server?.complimentaryExpiredAt ?? '');
    const recentExpiration = Number.isFinite(expiredAt) && Date.now() - expiredAt < EXPIRATION_PAYWALL_MS;
    if (!recentExpiration && profilCount === 0) return;
    markPaywallShown();
    openPaywall(recentExpiration ? 'expiration' : 'launch');
  }, [user, ready, profilsLoaded, isPremium, profilCount, server?.complimentaryExpiredAt, onboardingChecked]);

  // Redirect to auth if not logged in
  useEffect(() => {
    if (!user) router.replace('/(auth)');
  }, [user]);

  // Taps sur les notifications : lib/notificationRouting.ts (layout racine),
  // pour ne pas perdre celui qui lance l'app fermée.

  return (
    <Tabs
      screenOptions={{
        headerShown:      false,
        tabBarStyle:      { backgroundColor: '#16213e', borderTopColor: '#2d2d4e' },
        tabBarActiveTintColor:   '#6c63ff',
        tabBarInactiveTintColor: '#666',
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.capture'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="mic" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="tasks"
        options={{
          title: t('tabs.tasks'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="list" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="priorities"
        options={{
          title: t('tabs.priorities'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="flame" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('tabs.settings'),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="settings-outline" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
