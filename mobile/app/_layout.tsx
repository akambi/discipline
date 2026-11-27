import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { AuthProvider, useAuth } from '../lib/auth';
import { ProfilNamesProvider } from '../lib/profils';
import { PremiumProvider } from '../lib/premium';
import { registerForPushNotifications } from '../lib/push';
import { useNotificationRouting } from '../lib/notificationRouting';
import { useCaptureQueueFlusher } from '../lib/captureQueue';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList:   true,
    shouldPlaySound: false,
    shouldSetBadge:  false,
  }),
});

function RootLayoutInner() {
  const { user } = useAuth();
  useNotificationRouting();
  useCaptureQueueFlusher();

  useEffect(() => {
    if (!user) return;
    registerForPushNotifications(user.timezone);
  }, [user]);

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)"       options={{ headerShown: false }} />
        <Stack.Screen name="(onboarding)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)"       options={{ headerShown: false }} />
        <Stack.Screen name="confirmation" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="suggestions-review" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="confirmer-contrainte" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="signal-checkin" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="cercle" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="rituel" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
        <Stack.Screen name="paywall" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="clarifier" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="accomplie" options={{ headerShown: false, presentation: 'modal' }} />
      </Stack>
      <StatusBar style="light" />
    </>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <PremiumProvider>
        <ProfilNamesProvider>
          <RootLayoutInner />
        </ProfilNamesProvider>
      </PremiumProvider>
    </AuthProvider>
  );
}
