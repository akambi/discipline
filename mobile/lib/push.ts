import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import i18n from '../i18n';
import { registerPushToken } from './api';

const TOKEN_KEY = 'expo_push_token';

// Id `default` : canal utilisé par Expo quand le message n'a pas de channelId,
// donc aucune Lambda n'a besoin de le préciser.
export const ANDROID_CHANNEL_ID = 'default';

/**
 * Android 13+ : la fenêtre POST_NOTIFICATIONS ne s'affiche qu'une fois qu'un
 * canal existe — on le crée avant de demander l'autorisation.
 */
async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name:             i18n.t('common.remindersChannel'), // renommé à chaque enregistrement (1.6.0)
    importance:       Notifications.AndroidImportance.MAX,
    lightColor:       '#E84034',
    vibrationPattern: [0, 250, 250, 250],
  });
}

export async function registerForPushNotifications(timezone: string) {
  if (Platform.OS === 'web') return;

  try {
    await ensureAndroidChannel();

    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return;

    // Échoue sur Android tant que FCM n'est pas configuré (google-services.json).
    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    const { data: expoPushToken } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);

    await registerPushToken(expoPushToken, timezone, Platform.OS);
    await AsyncStorage.setItem(TOKEN_KEY, expoPushToken);
  } catch (e) {
    console.warn('Push registration failed:', e);
  }
}

/** Jeton de cet appareil, pour ne désinscrire que lui à la déconnexion. */
export async function getStoredPushToken() {
  return AsyncStorage.getItem(TOKEN_KEY);
}

export async function clearStoredPushToken() {
  await AsyncStorage.removeItem(TOKEN_KEY);
}
