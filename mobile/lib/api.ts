import AsyncStorage from '@react-native-async-storage/async-storage';

const AUTH_BASE    = process.env.EXPO_PUBLIC_AUTH_BASE    ?? 'https://vnptgcemoafkflkdu67gtgoysu0paomv.lambda-url.us-east-1.on.aws';
const API_BASE      = process.env.EXPO_PUBLIC_API_BASE     ?? 'https://kvs6tyi2seg7jefoi6rss62ju40wxygk.lambda-url.us-east-1.on.aws';
const CAPTURE_BASE  = process.env.EXPO_PUBLIC_CAPTURE_BASE ?? 'https://pw3oih2zbjbunnxjpgws4k5bie0upqnk.lambda-url.us-east-1.on.aws';

async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem('jwt_token');
}

async function apiFetch(path: string, options: RequestInit = {}, base: string = API_BASE): Promise<Response> {
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  return fetch(`${base}${path}`, { ...options, headers });
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export async function requestMagicLink(email: string) {
  const res = await fetch(`${AUTH_BASE}/auth/magic-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error((await res.json()).error ?? 'Erreur réseau');
  return res.json();
}

export async function verifyMagicLink(token: string) {
  const res = await fetch(`${AUTH_BASE}/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Lien invalide');
  return data as { token: string; userId: string; email: string; prenom: string; timezone: string; isNew: boolean };
}

// ─── Capture ──────────────────────────────────────────────────────────────────

export async function captureTask(content: string) {
  const res = await apiFetch('/tasks/capture', {
    method: 'POST',
    body: JSON.stringify({ content }),
  }, CAPTURE_BASE);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur capture');
  return data as { success: boolean; taskId: string; category: string; profilLie: string | null; nonNegociableLie: string | null };
}

// ─── Tasks ────────────────────────────────────────────────────────────────────

export interface Task {
  userId: string;
  taskId: string;
  content: string;
  category: string;
  profilLie: string | null;
  nonNegociableLie: string | null;
  statut: 'en_cours' | 'complete';
  createdAt: string;
  dateCompletion: string | null;
  deadline: string | null;
}

export async function fetchTasks(params: {
  search?: string;
  statut?: 'en_cours' | 'complete';
  cursor?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.search)  qs.set('search',  params.search);
  if (params.statut)  qs.set('statut',  params.statut);
  if (params.cursor)  qs.set('cursor',  params.cursor);
  if (params.limit)   qs.set('limit',   String(params.limit));

  const res  = await apiFetch(`/tasks?${qs}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur chargement tâches');
  return data as { tasks: Task[]; cursor: string | null };
}

export async function markTaskComplete(taskId: string, statut: 'en_cours' | 'complete') {
  const res  = await apiFetch(`/tasks/${taskId}`, {
    method: 'PATCH',
    body:   JSON.stringify({ statut }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour');
  return data;
}

// ─── Priorities ───────────────────────────────────────────────────────────────

export interface Signal {
  taskId: string;
  content: string;
  signal: 'critique' | 'important' | 'opportunite';
  raison: string;
  profilLie: string | null;
  nonNegociableLie: string | null;
  question: string;
}

export async function fetchPrioritiesToday() {
  const res  = await apiFetch('/priorities/today');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur priorités');
  return data as { date: string; signaux: Signal[]; empty?: boolean; recalculeManuel?: boolean };
}

export async function recalculatePriorities() {
  const res  = await apiFetch('/priorities/recalculate', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur recalcul');
  return data as { success: boolean; signaux: Signal[] };
}

// ─── Push ─────────────────────────────────────────────────────────────────────

export async function registerPushToken(expoPushToken: string, timezone: string) {
  const res = await apiFetch('/push/register', {
    method: 'POST',
    body:   JSON.stringify({ expoPushToken, timezone }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur enregistrement push');
  return data;
}

// ─── Profils ──────────────────────────────────────────────────────────────────

export interface Profil {
  userId: string;
  profilId: string;
  nom?: string;
  objectifEmotionnel?: string;
  actif: boolean;
  priorite: number;
  nonNegociables: string[];
  contrainte?: string;
  contrainteDate?: string;
  besoinConfirmationContrainte?: boolean;
}

export async function fetchProfils() {
  const res  = await apiFetch('/profils');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur chargement des réalisations');
  return data as { profils: Profil[] };
}

export async function createProfils(profils: { nom: string; contrainte?: string }[]) {
  const res  = await apiFetch('/profils', {
    method: 'POST',
    body:   JSON.stringify({ profils }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur création des réalisations');
  return data as { success: boolean; profils: Profil[] };
}

export async function setProfilActif(profilId: string, actif: boolean) {
  const res  = await apiFetch(`/profils/${profilId}`, {
    method: 'PATCH',
    body:   JSON.stringify({ actif }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour de la réalisation');
  return data;
}

export async function deleteProfil(profilId: string) {
  const res  = await apiFetch(`/profils/${profilId}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur suppression de la réalisation');
  return data as { success: boolean; profilId: string };
}

export async function updateContrainte(profilId: string, contrainte: string) {
  const res  = await apiFetch(`/profils/${profilId}/contrainte`, {
    method: 'PATCH',
    body:   JSON.stringify({ contrainte }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour de la contrainte');
  return data as { success: boolean; profilId: string; contrainte: string; contrainteDate: string };
}

// ─── User settings ────────────────────────────────────────────────────────────

export interface UserProfile {
  userId: string;
  email: string;
  prenom: string;
  timezone: string;
  heureNotifMatin: string;
  heureNotifSoir: string;
  heureNotifConfirmation: string;
  heureRappelSignal: string;
  phoneNumber: string | null;
  notifMatinActive: boolean;
  notifMidiActive: boolean;
  notifSoirActive: boolean;
  notifConfirmationActive: boolean;
}

export async function fetchMe() {
  const res  = await apiFetch('/users/me');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur chargement profil');
  return data as UserProfile;
}

export async function updateMe(patch: {
  heureNotifMatin?: string;
  heureNotifSoir?: string;
  heureNotifConfirmation?: string;
  heureRappelSignal?: string;
  phoneNumber?: string | null;
  notifMatinActive?: boolean;
  notifMidiActive?: boolean;
  notifSoirActive?: boolean;
  notifConfirmationActive?: boolean;
}) {
  const res  = await apiFetch('/users/me', {
    method: 'PATCH',
    body:   JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour profil');
  return data as UserProfile;
}

// ─── Suggestions de tâches ──────────────────────────────────────────────────────

export interface Suggestion {
  userId: string;
  suggestionId: string;
  profilId: string;
  content: string;
  category: string;
  createdAt: string;
  statut: 'pending' | 'accepted' | 'rejected';
}

export async function generateSuggestionsForProfil(profilId: string) {
  const res  = await apiFetch(`/profils/${profilId}/suggestions`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur génération des suggestions');
  return data as { success: boolean; suggestions: Suggestion[] };
}

export async function fetchSuggestions() {
  const res  = await apiFetch('/suggestions');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur chargement des suggestions');
  return data as { suggestions: Suggestion[] };
}

export async function respondToSuggestion(suggestionId: string, accepted: boolean) {
  const res  = await apiFetch(`/suggestions/${suggestionId}/respond`, {
    method: 'POST',
    body:   JSON.stringify({ accepted }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur réponse à la suggestion');
  return data as { success: boolean; suggestionId: string; statut: string; taskId: string | null };
}

// ─── Priorities confirmation ───────────────────────────────────────────────────

export async function confirmPriorities(totalSignaux: number, completes: number) {
  const res  = await apiFetch('/priorities/confirm', {
    method: 'POST',
    body:   JSON.stringify({ totalSignaux, completes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur confirmation');
  return data as { success: boolean; date: string; totalSignaux: number; completes: number };
}

// ─── Cercle d'appartenance ──────────────────────────────────────────────────────
//
// Flux d'événements curaté manuellement par l'admin (écriture directe en
// DynamoDB) — jamais de nom, ville, ou compteur de membres dans les données
// retournées ici.

export interface CercleEvent {
  cercle: string;
  eventId: string;
  type: 'victoire' | 'progression' | 'recit';
  titre: string;
  contenu: string;
  datePublication: string;
  important?: boolean;
}

export async function fetchCercleEvents() {
  const res  = await apiFetch('/cercle/events');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur chargement du cercle');
  return data as { events: CercleEvent[]; hasUnseen: boolean };
}

export async function markCercleVu() {
  const res  = await apiFetch('/cercle/vu', { method: 'PATCH' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour du cercle');
  return data as { success: boolean };
}

