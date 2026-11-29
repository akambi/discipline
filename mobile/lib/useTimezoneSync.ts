import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useAuth } from './auth';
import { updateTimezone } from './api';
import { getDeviceTimezone } from './timezone';

/**
 * 1.5.1 — envoie le fuseau de l'appareil au serveur au démarrage, après chaque
 * connexion et au retour dans l'app, s'il diffère de celui du compte. Le
 * serveur l'ignore si l'utilisateur a choisi son fuseau à la main ; la réponse
 * donne le fuseau effectif, gardé en mémoire.
 */
export function useTimezoneSync() {
  const { user, updateUser } = useAuth();
  // Dernier fuseau envoyé pour ce compte : pas de renvoi à chaque retour dans
  // l'app quand le serveur garde un choix manuel différent.
  const lastSent = useRef<string | null>(null);
  const userId   = user?.userId ?? null;
  const userTz   = user?.timezone ?? null;
  const updateUserRef = useRef(updateUser);
  updateUserRef.current = updateUser;

  useEffect(() => { lastSent.current = null; }, [userId]);

  useEffect(() => {
    if (!userId) return;

    async function sync() {
      const device = getDeviceTimezone();
      if (!device || device === lastSent.current) return;
      if (device === userTz && lastSent.current !== null) return;
      lastSent.current = device;
      try {
        const res = await updateTimezone(device, 'auto');
        if (res.timezone && res.timezone !== userTz) await updateUserRef.current({ timezone: res.timezone });
      } catch {
        lastSent.current = null; // réessai au prochain retour dans l'app
      }
    }

    sync();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') sync(); });
    return () => sub.remove();
  }, [userId, userTz]);
}
