import { useEffect, useRef } from 'react';
import { router, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useAuth } from './auth';

// Tap sur une notification → écran. Monté dans le layout racine (et non plus
// dans les onglets) pour ne pas perdre le tap qui a lancé l'app fermée.

function hrefFor(data: any): Href | null {
  switch (data?.screen) {
    case 'rituel':       return '/rituel?src=notification' as Href;
    case 'priorities':   return '/(tabs)/priorities';
    case 'tasks':        return '/(tabs)/tasks';
    case 'confirmation': return '/confirmation';
    // Fin d'un accès offert (codes partenaires, push-morning).
    case 'paywall':
      return { pathname: '/paywall', params: { source: data.source === 'expiration' ? 'expiration' : 'settings' } } as Href;
    case 'signal-checkin':
      return {
        pathname: '/signal-checkin',
        params: {
          taskId:           data.taskId,
          question:         data.question,
          content:          data.content,
          profilLie:        data.profilLie,
          nonNegociableLie: data.nonNegociableLie,
        },
      } as Href;
    default: return null;
  }
}

// Écran demandé avant que la session soit prête (app fermée, ou pas encore
// connecté) : rejoué une fois l'utilisateur connecté.
let pendingHref: Href | null = null;
const handled = new Set<string>();

export function setPendingRoute(href: Href) {
  pendingHref = href;
}

// Délai : laisse la redirection initiale (index → onglets, verify → onglets)
// se faire avant d'empiler l'écran demandé par-dessus.
const NAVIGATION_DELAY_MS = 600;

export function useNotificationRouting() {
  const { user, loading } = useAuth();
  const ready = !loading && !!user;
  // Ref : le listener est créé une seule fois, il doit lire l'état courant.
  const readyRef = useRef(ready);
  readyRef.current = ready;

  useEffect(() => {
    function handle(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handled.has(id)) return;
      handled.add(id);
      const href = hrefFor(response.notification.request.content.data);
      if (href) pendingHref = href;
      Notifications.clearLastNotificationResponseAsync().catch(() => {});
      flush();
    }

    Notifications.getLastNotificationResponseAsync().then(handle).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (ready) flush();
  }, [ready]);

  function flush() {
    if (!readyRef.current || !pendingHref) return;
    const href = pendingHref;
    pendingHref = null;
    setTimeout(() => router.push(href), NAVIGATION_DELAY_MS);
  }
}
