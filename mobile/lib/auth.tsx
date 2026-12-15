import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { unregisterPushToken } from './api';
import { clearStoredPushToken, getStoredPushToken } from './push';
import { syncLanguageAfterLogin } from './languageSync';

interface AuthUser {
  token:    string;
  userId:   string;
  email:    string;
  prenom:   string;
  timezone: string;
}

interface AuthContextType {
  user:    AuthUser | null;
  loading: boolean;
  /** language : langue du compte renvoyée par la connexion (1.6.0). */
  signIn:  (userData: AuthUser, session?: { language?: string | null }) => Promise<void>;
  /** Met à jour l'utilisateur gardé en mémoire (ex. fuseau corrigé). */
  updateUser: (patch: Partial<Omit<AuthUser, 'token'>>) => Promise<void>;
  /** skipServer : compte déjà supprimé côté serveur, rien à désinscrire. */
  signOut: (opts?: { skipServer?: boolean }) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user,    setUser]    = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.getItem('auth_user')
      .then(stored => {
        if (stored) setUser(JSON.parse(stored));
      })
      .finally(() => setLoading(false));
  }, []);

  async function signIn(userData: AuthUser, session: { language?: string | null } = {}) {
    await AsyncStorage.setItem('auth_user',  JSON.stringify(userData));
    await AsyncStorage.setItem('jwt_token',  userData.token);
    // Langue réglée avant d'afficher les écrans connectés (voir lib/languageSync.ts).
    await syncLanguageAfterLogin(session.language).catch(() => {});
    setUser(userData);
  }

  async function updateUser(patch: Partial<Omit<AuthUser, 'token'>>) {
    const stored = await AsyncStorage.getItem('auth_user');
    if (!stored) return;
    const next = { ...JSON.parse(stored), ...patch };
    await AsyncStorage.setItem('auth_user', JSON.stringify(next));
    setUser(next);
  }

  async function signOut(opts: { skipServer?: boolean } = {}) {
    // Le téléphone ne doit plus recevoir de rappels une fois déconnecté.
    // Best-effort : un échec réseau ne bloque jamais la déconnexion.
    if (!opts.skipServer) {
      // Ne retire que cet appareil (l'iPhone et l'Android sont indépendants).
      const token = await getStoredPushToken().catch(() => null);
      await unregisterPushToken(token).catch(e => console.warn('unregisterPushToken:', e));
    }
    await clearStoredPushToken().catch(() => {});
    await AsyncStorage.multiRemove(['auth_user', 'jwt_token']);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, signIn, updateUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
