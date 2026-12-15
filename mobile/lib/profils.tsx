import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Text, StyleProp, TextStyle } from 'react-native';
import { fetchProfils, Profil } from './api';
import i18n from '../i18n';
import { useAuth } from './auth';

// Les tâches et les signaux référencent une réalisation par son identifiant
// technique (profilLie = profilId, ex. "achat_maison"). Ce contexte garde la
// correspondance profilId → nom affichable, partagée par tous les écrans.

interface ProfilNamesContextType {
  /** Nom affichable, ou null si la réalisation n'existe pas (supprimée) ou pas encore chargée. */
  getProfilName: (profilId: string | null | undefined) => string | null;
  /** Recharge la liste (au focus d'un écran, après création/suppression). */
  refreshProfilNames: () => Promise<void>;
  loaded: boolean;
  /** Nombre de réalisations de l'utilisateur (0 tant que non chargé). */
  count: number;
}

const ProfilNamesContext = createContext<ProfilNamesContextType | null>(null);

// Réalisation sans nom (anciennes données) : on dérive un libellé de l'identifiant
// plutôt que d'afficher le slug brut. "achat_maison" → "Achat maison".
export function formatProfilId(profilId: string): string {
  const withSpaces = profilId.replace(/_/g, ' ').trim();
  return withSpaces.charAt(0).toUpperCase() + withSpaces.slice(1);
}

export function displayNameOf(p: Pick<Profil, 'profilId' | 'nom' | 'objectifEmotionnel' | 'title'>): string {
  const nom = (p.title || p.nom || p.objectifEmotionnel || '').trim();
  return nom || formatProfilId(p.profilId);
}

export function ProfilNamesProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [names,  setNames]  = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const currentUserId = useRef<string | null>(user?.userId ?? null);
  currentUserId.current = user?.userId ?? null;

  const refreshProfilNames = useCallback(async () => {
    if (!user) return;
    // Plusieurs écrans peuvent demander un rafraîchissement au même moment.
    if (inFlight.current) return inFlight.current;
    const requestedFor = user.userId;
    inFlight.current = fetchProfils()
      .then(res => {
        // Réponse arrivée après une déconnexion / un changement de compte : ignorée.
        if (currentUserId.current !== requestedFor) return;
        setNames(Object.fromEntries(res.profils.map(p => [p.profilId, displayNameOf(p)])));
        setLoaded(true);
      })
      .catch(() => { /* on garde la dernière liste connue */ })
      .finally(() => { inFlight.current = null; });
    return inFlight.current;
  }, [user]);

  // Changement de compte : on repart d'une liste vide, jamais celle de l'utilisateur précédent.
  useEffect(() => {
    setNames({});
    setLoaded(false);
    inFlight.current = null;
    if (user) refreshProfilNames();
  }, [user?.userId]);

  const getProfilName = useCallback(
    (profilId: string | null | undefined) => (profilId ? names[profilId] ?? null : null),
    [names],
  );

  return (
    <ProfilNamesContext.Provider value={{ getProfilName, refreshProfilNames, loaded, count: Object.keys(names).length }}>
      {children}
    </ProfilNamesContext.Provider>
  );
}

export function useProfilNames() {
  const ctx = useContext(ProfilNamesContext);
  if (!ctx) throw new Error('useProfilNames must be used inside ProfilNamesProvider');
  return ctx;
}

// Étiquette de réalisation : une ligne, tronquée en fin (« … »). Rien n'est
// affiché si la réalisation est introuvable ou pas encore chargée, pour ne
// jamais montrer l'identifiant technique, même brièvement.
export function ProfilBadge({ profilId, style }: { profilId: string | null | undefined; style?: StyleProp<TextStyle> }) {
  const { getProfilName } = useProfilNames();
  const name = getProfilName(profilId);
  if (!name) return null;
  return (
    <Text
      style={[{ maxWidth: '60%', flexShrink: 1 }, style]}
      numberOfLines={1}
      ellipsizeMode="tail"
      accessibilityLabel={i18n.t('goals.badgeA11y', { goal: name })}
    >
      {name}
    </Text>
  );
}
