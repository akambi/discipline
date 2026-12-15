import { useEffect, useState, type ReactNode } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { initLanguage } from '../i18n';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { AuthProvider, useAuth } from '../lib/auth';
import { ProfilNamesProvider } from '../lib/profils';
import { PremiumProvider } from '../lib/premium';
import { registerForPushNotifications } from '../lib/push';
import { useTimezoneSync } from '../lib/useTimezoneSync';
import { getDeviceTimezone } from '../lib/timezone';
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
  useTimezoneSync();

  useEffect(() => {
    if (!user) return;
    registerForPushNotifications(getDeviceTimezone() ?? user.timezone);
  }, [user?.userId]);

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

// 1.6.0 : la langue est lue (AsyncStorage) avant le premier écran, pour ne
// jamais afficher un écran en français puis en anglais.
function LanguageGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { initLanguage().finally(() => setReady(true)); }, []);
  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1a1a2e' }}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }
  return <>{children}</>;
}

export default function RootLayout() {
  return (
    <LanguageGate>
    <AuthProvider>
      <PremiumProvider>
        <ProfilNamesProvider>
          <RootLayoutInner />
        </ProfilNamesProvider>
      </PremiumProvider>
    </AuthProvider>
    </LanguageGate>
  );
}
