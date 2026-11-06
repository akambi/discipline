import { Tabs, router } from 'expo-router';
import { useEffect } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { useAuth } from '../../lib/auth';
import { usePremium } from '../../lib/premium';
import { useProfilNames } from '../../lib/profils';

export default function TabsLayout() {
  const { user } = useAuth();
  const { isPremium, ready, openPaywall, paywallShownThisLaunch, markPaywallShown } = usePremium();
  const { loaded: profilsLoaded, count: profilCount } = useProfilNames();

  // Utilisateur non premium qui a déjà au moins une réalisation (y compris les
  // utilisateurs existants qui passent en 1.2) : paywall au plus une fois par
  // lancement. Sans réalisation, pas de paywall automatique (il viendra à la
  // création de la première, ou via un écran verrouillé).
  useEffect(() => {
    if (!user || !ready || !profilsLoaded || isPremium) return;
    if (paywallShownThisLaunch() || profilCount === 0) return;
    markPaywallShown();
    openPaywall('launch');
  }, [user, ready, profilsLoaded, isPremium, profilCount]);

  // Redirect to auth if not logged in
  useEffect(() => {
    if (!user) router.replace('/(auth)/');
  }, [user]);

  // Handle tap on push notification
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(response => {
      const data = response.notification.request.content.data as any;
      if (data?.screen === 'priorities')   router.push('/(tabs)/priorities');
      if (data?.screen === 'tasks')        router.push('/(tabs)/tasks');
      if (data?.screen === 'confirmation') router.push('/confirmation');
      if (data?.screen === 'signal-checkin') {
        router.push({
          pathname: '/signal-checkin',
          params: {
            taskId:           data.taskId,
            question:         data.question,
            content:          data.content,
            profilLie:        data.profilLie,
            nonNegociableLie: data.nonNegociableLie,
          },
        });
      }
    });
    return () => sub.remove();
  }, []);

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
          title: 'Capturer',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="mic" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="tasks"
        options={{
          title: 'Tâches',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="list" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="priorities"
        options={{
          title: 'Priorités',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="flame" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Réglages',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="settings-outline" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
