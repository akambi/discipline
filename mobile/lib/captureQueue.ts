import { useEffect } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, CaptureResult, PremiumRequiredError, captureTask } from './api';
import { useAuth } from './auth';

// File locale des tâches capturées pendant le rituel. Chaque tâche est
// d'abord mise en file, puis envoyée ; en cas d'échec réseau elle y reste et
// repart plus tard (ajout suivant, retour au premier plan, toutes les 10 s sur
// l'écran du rituel, démarrage de l'app). clientTaskId rend le renvoi
// idempotent côté serveur.

const STORAGE_KEY = 'rituel_capture_queue';

export interface QueuedTask {
  clientTaskId: string;
  content: string;
  createdAt: string;
}

export type QueueEvent =
  | { type: 'sent'; clientTaskId: string; result: CaptureResult }
  | { type: 'dropped'; clientTaskId: string; error: string }
  | { type: 'changed'; pending: string[] };

const listeners = new Set<(e: QueueEvent) => void>();
let flushing: Promise<void> | null = null;

export function subscribeQueue(fn: (e: QueueEvent) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(e: QueueEvent) {
  listeners.forEach(fn => fn(e));
}

export async function readQueue(): Promise<QueuedTask[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(queue: QueuedTask[]) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  emit({ type: 'changed', pending: queue.map(t => t.clientTaskId) });
}

/** uuid v4 (identifiant d'idempotence, pas un secret : Math.random suffit). */
export function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function enqueueTask(content: string): Promise<QueuedTask> {
  const task = { clientTaskId: uuidv4(), content, createdAt: new Date().toISOString() };
  await writeQueue([...(await readQueue()), task]);
  return task;
}

export async function removeQueued(clientTaskId: string) {
  await writeQueue((await readQueue()).filter(t => t.clientTaskId !== clientTaskId));
}

// Erreur définitive (requête refusée) : inutile de réessayer.
function isPermanent(e: unknown) {
  return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

/**
 * Envoie la file dans l'ordre (relue à chaque tour : une tâche ajoutée pendant
 * l'envoi part dans la même passe) ; s'arrête au premier échec réseau.
 */
export function flushQueue(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      const tried = new Set<string>();
      for (;;) {
        const task = (await readQueue()).find(t => !tried.has(t.clientTaskId));
        if (!task) return;
        tried.add(task.clientTaskId);
        try {
          const result = await captureTask(task.content, { clientTaskId: task.clientTaskId, source: 'rituel' });
          await removeQueued(task.clientTaskId);
          emit({ type: 'sent', clientTaskId: task.clientTaskId, result });
        } catch (e: any) {
          if (e instanceof PremiumRequiredError) return; // paywall ouvert, la file est gardée
          if (isPermanent(e)) {
            await removeQueued(task.clientTaskId);
            emit({ type: 'dropped', clientTaskId: task.clientTaskId, error: e.message });
            continue;
          }
          return; // hors ligne ou serveur indisponible : on réessaiera
        }
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Layout racine : vide la file au démarrage et au retour au premier plan. */
export function useCaptureQueueFlusher() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    flushQueue();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') flushQueue(); });
    return () => sub.remove();
  }, [user]);
}
