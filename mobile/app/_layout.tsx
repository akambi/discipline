import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';
import { AuthProvider, useAuth } from '../lib/auth';
import { ProfilNamesProvider } from '../lib/profils';
import { PremiumProvider } from '../lib/premium';
import { registerPushToken } from '../lib/api';
import { Platform } from 'react-native';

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
        <Stack.Screen name="paywall" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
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

async function registerForPushNotifications(timezone: string) {
  if (Platform.OS === 'web') return;

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;

  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') return;

  const tokenData = await Notifications.getExpoPushTokenAsync();
  const expoPushToken = tokenData.data;

  try {
    await registerPushToken(expoPushToken, timezone);
  } catch (e) {
    console.warn('Push token registration failed:', e);
  }
}
