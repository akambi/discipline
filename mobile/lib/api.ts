import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDeviceTimezone, type TimezoneSource } from './timezone';
import i18n, { currentLanguage, type Language } from '../i18n';

const AUTH_BASE    = process.env.EXPO_PUBLIC_AUTH_BASE    ?? 'https://vnptgcemoafkflkdu67gtgoysu0paomv.lambda-url.us-east-1.on.aws';
const API_BASE      = process.env.EXPO_PUBLIC_API_BASE     ?? 'https://kvs6tyi2seg7jefoi6rss62ju40wxygk.lambda-url.us-east-1.on.aws';
const CAPTURE_BASE  = process.env.EXPO_PUBLIC_CAPTURE_BASE ?? 'https://pw3oih2zbjbunnxjpgws4k5bie0upqnk.lambda-url.us-east-1.on.aws';

async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem('jwt_token');
}

// 402 premium_required : le serveur refuse une fonction réservée à Premium.
// PremiumProvider s'abonne ici pour ouvrir le paywall, quel que soit l'écran.
export class PremiumRequiredError extends Error {
  constructor() { super(i18n.t('apiErrors.premiumOnly')); this.name = 'PremiumRequiredError'; }
}

let premiumRequiredHandler: (() => void) | null = null;
export function setPremiumRequiredHandler(fn: (() => void) | null) {
  premiumRequiredHandler = fn;
}

async function apiFetch(path: string, options: RequestInit = {}, base: string = API_BASE): Promise<Response> {
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // 1.6.0 : messages d'erreur du serveur dans la langue de l'app.
    'Accept-Language': currentLanguage(),
    ...(options.headers as Record<string, string> ?? {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, { ...options, headers });
  if (res.status === 402) {
    premiumRequiredHandler?.();
    throw new PremiumRequiredError();
  }
  return res;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export type MagicLinkMode = 'link' | 'code';

function authHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json', 'Accept-Language': currentLanguage() };
}

export async function requestMagicLink(email: string): Promise<{ success: boolean; mode: MagicLinkMode }> {
  const res = await fetch(`${AUTH_BASE}/auth/magic-link`, {
    method: 'POST',
    headers: authHeaders(),
    // 1.6.0 : langue de l'email de connexion et du compte créé.
    body: JSON.stringify({ email, language: currentLanguage() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.network'));
  return { success: !!data.success, mode: data.mode === 'code' ? 'code' : 'link' };
}

export interface SessionResponse {
  token: string; userId: string; email: string; prenom: string; timezone: string; isNew: boolean;
  /** 1.6.0 : null pour un compte antérieur sans langue enregistrée. */
  language?: Language | null;
}

// Compte de démo (review Apple) : connexion par code, sans email.
export async function loginWithCode(email: string, code: string) {
  const res = await fetch(`${AUTH_BASE}/auth/code`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, code, timezone: getDeviceTimezone(), language: currentLanguage() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.invalidCode'));
  return data as SessionResponse;
}

export async function verifyMagicLink(token: string) {
  const res = await fetch(`${AUTH_BASE}/auth/verify`, {
    method: 'POST',
    headers: authHeaders(),
    // 1.5.1 : fuseau de l'appareil, utilisé à la création du compte.
    body: JSON.stringify({ token, timezone: getDeviceTimezone(), language: currentLanguage() }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.invalidLink'));
  return data as SessionResponse;
}

// ─── Capture ──────────────────────────────────────────────────────────────────

/** Erreur HTTP renvoyée par le serveur (≠ échec réseau, qui lève un TypeError). */
export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); this.name = 'ApiError'; }
}

export interface CaptureResult {
  success: boolean; taskId: string; category: string; profilLie: string | null; nonNegociableLie: string | null;
}

/**
 * clientTaskId (uuid v4) rend l'envoi idempotent : un renvoi depuis la file
 * hors ligne du rituel ne crée jamais de doublon.
 */
export async function captureTask(content: string, opts: { clientTaskId?: string; source?: 'capture' | 'rituel' } = {}) {
  const res = await apiFetch('/tasks/capture', {
    method: 'POST',
    body: JSON.stringify({ content, ...opts }),
  }, CAPTURE_BASE);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? i18n.t('apiErrors.capture'), res.status);
  return data as CaptureResult;
}

export async function deleteTask(taskId: string) {
  const res  = await apiFetch(`/tasks/${taskId}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) throw new ApiError(data.error ?? i18n.t('apiErrors.delete'), res.status);
  return { success: true };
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
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadTasks'));
  return data as { tasks: Task[]; cursor: string | null };
}

/** 1.5.0 : texte, échéance et réalisation liée modifiables (toutes les tâches). */
export async function updateTask(taskId: string, patch: { content?: string; deadline?: string | null; profilLie?: string | null }) {
  const res  = await apiFetch(`/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify(patch) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? i18n.t('apiErrors.update'), res.status);
  return data as { success: boolean; taskId: string };
}

export async function markTaskComplete(taskId: string, statut: 'en_cours' | 'complete') {
  const res  = await apiFetch(`/tasks/${taskId}`, {
    method: 'PATCH',
    body:   JSON.stringify({ statut }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.update'));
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
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.priorities'));
  return data as { date: string; signaux: Signal[]; empty?: boolean; recalculeManuel?: boolean };
}

export async function fetchPrioritiesTomorrow() {
  const res  = await apiFetch('/priorities/tomorrow');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.priorities'));
  return data as { date: string; signaux: Signal[]; empty?: boolean };
}

// ─── Rituel de fin de journée ─────────────────────────────────────────────────

export interface BilanTask {
  taskId: string;
  content: string;
  statut: 'en_cours' | 'complete';
  category: string | null;
  profilLie: string | null;
  signal?: Signal['signal'];
}

export async function fetchRituelBilan() {
  const res  = await apiFetch('/rituel/bilan');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadBilan'));
  return data as { date: string; hasSignaux: boolean; priorites: BilanTask[]; autres: BilanTask[]; revue?: Revue | null };
}

// ─── Revue de la semaine (1.5.0) ──────────────────────────────────────────────

export interface Revue {
  semaine: { debut: string; fin: string };
  realisations: { profilId: string; title: string; mainObstacle: string; tachesTerminees: { taskId: string; content: string }[] }[];
}

export interface RevueAnswer {
  profilId: string;
  toujoursPriorite?: boolean | null;
  obstacleConfirme?: boolean | null;
  note?: string;
}

export async function postRevue(realisations: RevueAnswer[]) {
  const res  = await apiFetch('/rituel/revue', { method: 'POST', body: JSON.stringify({ realisations }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? i18n.t('apiErrors.saveReview'), res.status);
  return data as { success: boolean; count: number };
}

/** Recalcule les priorités de demain. `signal` permet d'abandonner après 15 s. */
export async function computeRituelDemain(signal?: AbortSignal) {
  const res  = await apiFetch('/rituel/demain', { method: 'POST', signal });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.recalc'));
  return data as { date: string; signaux: Signal[] };
}

export async function recalculatePriorities() {
  const res  = await apiFetch('/priorities/recalculate', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.recalc'));
  return data as { success: boolean; signaux: Signal[] };
}

// ─── Push ─────────────────────────────────────────────────────────────────────

export async function registerPushToken(expoPushToken: string, timezone: string, platform: string) {
  const res = await apiFetch('/push/register', {
    method: 'POST',
    body:   JSON.stringify({ expoPushToken, timezone, platform }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.pushRegister'));
  return data;
}

/** Sans jeton : retire tous les appareils (comportement antérieur à la 1.3). */
export async function unregisterPushToken(expoPushToken?: string | null) {
  const res = await apiFetch('/push/unregister', {
    method: 'POST',
    body:   JSON.stringify(expoPushToken ? { expoPushToken } : {}),
  });
  if (!res.ok) throw new Error(i18n.t('apiErrors.pushUnregister'));
}

// ─── Compte ───────────────────────────────────────────────────────────────────

export async function deleteAccount() {
  const res  = await apiFetch('/users/me', { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.deleteAccount'));
  return data as { success: boolean };
}

// ─── Abonnement ───────────────────────────────────────────────────────────────

/** Met à jour le statut serveur depuis RevenueCat juste après un achat / une restauration. */
export async function syncSubscription() {
  const res  = await apiFetch('/subscription/sync', { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.syncSub'));
  return data as { premium: ServerPremium };
}

export type ClientEvent =
  | 'paywall_viewed' | 'restore'
  | 'ritual_opened' | 'ritual_step_completed' | 'ritual_skipped' | 'ritual_completed'
  | 'tasks_captured_count' | 'tasks_completed_count'
  | 'onboarding_started' | 'onboarding_completed' | 'first_priorities_viewed'
  | 'weekly_review_opened' | 'weekly_review_completed'
  // 1.5.1
  | 'mic_permission_prompt_shown' | 'mic_permission_granted' | 'mic_permission_denied'
  | 'mic_settings_opened' | 'speech_error';

export interface EventProps {
  source?: string; found?: boolean; platform?: string;
  step?: 1 | 2 | 3 | 4 | 5; count?: number;
  tasks_captured_count?: number; tasks_completed_count?: number; duree_s?: number;
  code?: string; screen?: string;
}

/** Événement analytique (best-effort, n'échoue jamais). */
export function logEvent(event: ClientEvent, props: EventProps = {}) {
  apiFetch('/events', { method: 'POST', body: JSON.stringify({ event, props }) }).catch(() => {});
}

// ─── Profils ──────────────────────────────────────────────────────────────────

export type Clarity = 'vague' | 'correct' | 'precis';
export type ProfilStatus = 'active' | 'en_pause' | 'accomplie';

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
  // 1.5.0 — absents des réponses d'un serveur antérieur
  title?: string;
  why?: string;
  deadline?: string;
  mainObstacle?: string;
  lever?: string;
  clarity?: Clarity;
  clarifiedAt?: string;
  status?: ProfilStatus;
  createdAt?: string;
  achievedAt?: string;
  lastReviewedAt?: string;
  driftCard?: { signaux: string[]; joursSansAvancer: number | null; detectedAt: string };
  invitationPreciserVueAt?: string;
}

export function profilStatus(p: Profil): ProfilStatus {
  return p.status ?? (p.actif === false ? 'en_pause' : 'active');
}

export async function fetchProfils() {
  const res  = await apiFetch('/profils');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadGoals'));
  return data as { profils: Profil[] };
}

/** Réalisation saisie sans entretien (« Remplir moi-même »). */
export async function createProfils(profils: { title: string; why?: string; mainObstacle?: string; lever?: string; deadline?: string | null }[]) {
  const res  = await apiFetch('/profils', {
    method: 'POST',
    body:   JSON.stringify({ profils }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.createGoals'));
  return data as { success: boolean; profils: Profil[] };
}

export async function setProfilStatus(profilId: string, status: ProfilStatus) {
  const res  = await apiFetch(`/profils/${profilId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? i18n.t('apiErrors.updateGoal'), res.status);
  return data as { success: boolean; profilId: string; status: ProfilStatus };
}

export interface ProfilFields { title?: string; why?: string; deadline?: string | null; mainObstacle?: string; lever?: string }

/** Modification d'une réalisation : renvoie la clarté réévaluée (« vague » → proposer de préciser). */
export async function updateProfil(profilId: string, fields: ProfilFields) {
  const res  = await apiFetch(`/profils/${profilId}`, { method: 'PATCH', body: JSON.stringify(fields) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? i18n.t('apiErrors.updateGoal'), res.status);
  return data as { success: boolean; profil: Profil; clarity: Clarity | null };
}

export async function driftAction(profilId: string, action: 'continue' | 'modify' | 'pause') {
  const res = await apiFetch(`/profils/${profilId}/drift`, { method: 'POST', body: JSON.stringify({ action }) });
  if (!res.ok) throw new ApiError(i18n.t('common.error'), res.status);
}

export function markInvitationVue(profilId: string) {
  apiFetch(`/profils/${profilId}/invitation-vue`, { method: 'POST' }).catch(() => {});
}

export async function deleteProfil(profilId: string) {
  const res  = await apiFetch(`/profils/${profilId}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.deleteGoal'));
  return data as { success: boolean; profilId: string };
}

export async function updateContrainte(profilId: string, contrainte: string) {
  const res  = await apiFetch(`/profils/${profilId}/contrainte`, {
    method: 'PATCH',
    body:   JSON.stringify({ contrainte }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.updateConstraint'));
  return data as { success: boolean; profilId: string; contrainte: string; contrainteDate: string; clarity?: Clarity | null };
}

// ─── Entretien de clarification (1.5.0) ─────────────────────────────────────────

export type ClarificationMode = 'onboarding' | 'nouvelle' | 'preciser' | 'verification' | 'obstacle';

export interface Synthese {
  title: string;
  why: string;
  mainObstacle: string;
  lever: string;
  deadline: string | null;
}

export type ClarificationTour =
  | { type: 'question'; numero: number; question: string; options: string[]; cible: 'resultat' | 'echeance' | 'obstacle'; clarity: Clarity }
  | { type: 'synthese'; synthese: Synthese; clarity: Clarity }
  | { type: 'detresse' }
  | { type: 'hors_sujet' };

export interface ClarificationSession {
  clarificationId: string;
  mode: ClarificationMode;
  profilId: string | null;
  statut: 'en_cours' | 'validee' | 'abandonnee' | 'detresse';
  tour: ClarificationTour | null;
}

async function clarificationCall(path: string, body?: unknown, method = 'POST') {
  const res  = await apiFetch(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new ApiError(data.error ?? i18n.t('common.error'), res.status) as ApiError & { code?: string };
    err.code = data.code;
    throw err;
  }
  return data;
}

export function startClarification(mode: ClarificationMode, rawInput: string, profilId?: string) {
  return clarificationCall('/clarifications', { mode, rawInput, ...(profilId ? { profilId } : {}) }) as Promise<ClarificationSession>;
}

/** tourId (uuid par réponse) : un renvoi après une coupure réseau ne consomme pas de relance. */
export function answerClarification(clarificationId: string, answer: { texte?: string; option?: string; passer?: boolean }, tourId: string) {
  return clarificationCall(`/clarifications/${clarificationId}/reponse`, { ...answer, tourId }) as Promise<ClarificationSession>;
}

export function getClarification(clarificationId: string) {
  return clarificationCall(`/clarifications/${clarificationId}`, undefined, 'GET') as Promise<ClarificationSession>;
}

export function validateClarification(clarificationId: string, synthese: Synthese, corrigee: boolean) {
  return clarificationCall(`/clarifications/${clarificationId}/valider`, { synthese, corrigee }) as Promise<{ success: boolean; profil: Profil; clarity: Clarity | null }>;
}

export function fetchPremieresPriorites(profilId: string) {
  return clarificationCall('/onboarding/premieres-priorites', { profilId }) as Promise<{ date: string; signaux: Signal[]; deja?: boolean }>;
}

// ─── User settings ────────────────────────────────────────────────────────────

export interface UserProfile {
  userId: string;
  email: string;
  prenom: string;
  timezone: string;
  /** 1.5.1 — absent d'un serveur antérieur (= auto). */
  timezoneSource?: TimezoneSource;
  heureNotifMatin: string;
  heureNotifSoir: string;
  heureNotifConfirmation: string;
  heureRappelSignal: string;
  phoneNumber: string | null;
  notifMatinActive: boolean;
  notifMidiActive: boolean;
  notifSoirActive: boolean;
  notifConfirmationActive: boolean;
  premium?: ServerPremium;
  // 1.5.0
  onboardingStep?: OnboardingStep;
  jourRevue?: number;
  /** 1.6.0 — absent d'un serveur antérieur (= fr). */
  language?: Language;
}

export type OnboardingStep = 'promesse' | 'entretien' | 'priorites' | 'capture' | 'termine';

export interface ServerPremium {
  actif: boolean;
  source: 'store' | 'complimentary' | null;
  complimentary: boolean;
  status: 'trial' | 'active' | 'cancelled' | 'billing_issue' | 'expired' | null;
  productId: string | null;
  expiresAt: string | null;
  isTrial: boolean;
  // v1.4.0 — accès offert à durée limitée (codes partenaires). Absents des
  // réponses d'un serveur antérieur.
  complimentaryPermanent?: boolean;
  complimentaryUntil?: string | null;
  complimentaryLabel?: string | null;
  complimentaryExpiredAt?: string | null;
}

export async function fetchMe() {
  const res  = await apiFetch('/users/me');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadProfile'));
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
  onboardingStep?: OnboardingStep;
  jourRevue?: number;
  language?: Language;
}) {
  const res  = await apiFetch('/users/me', {
    method: 'PATCH',
    body:   JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.updateProfile'));
  return data as UserProfile;
}

/**
 * 1.5.1 — fuseau du compte. source auto : fuseau de l'appareil (ignoré par le
 * serveur si l'utilisateur l'a choisi à la main, sauf reset) ; manual : choix
 * dans les Réglages.
 */
export async function updateTimezone(timezone: string, source: TimezoneSource, reset = false) {
  const res  = await apiFetch('/users/me/timezone', {
    method: 'PUT',
    body:   JSON.stringify({ timezone, source, ...(reset ? { reset: true } : {}) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.updateTz'));
  return data as { timezone: string; timezoneSource: TimezoneSource; changed: boolean };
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
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.genSuggestions'));
  return data as { success: boolean; suggestions: Suggestion[] };
}

export async function fetchSuggestions() {
  const res  = await apiFetch('/suggestions');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadSuggestions'));
  return data as { suggestions: Suggestion[] };
}

export async function respondToSuggestion(suggestionId: string, accepted: boolean) {
  const res  = await apiFetch(`/suggestions/${suggestionId}/respond`, {
    method: 'POST',
    body:   JSON.stringify({ accepted }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.answerSuggestion'));
  return data as { success: boolean; suggestionId: string; statut: string; taskId: string | null };
}

// ─── Priorities confirmation ───────────────────────────────────────────────────

export async function confirmPriorities(totalSignaux: number, completes: number) {
  const res  = await apiFetch('/priorities/confirm', {
    method: 'POST',
    body:   JSON.stringify({ totalSignaux, completes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.confirm'));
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
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.loadCircle'));
  return data as { events: CercleEvent[]; hasUnseen: boolean };
}

export async function markCercleVu() {
  const res  = await apiFetch('/cercle/vu', { method: 'PATCH' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? i18n.t('apiErrors.updateCircle'));
  return data as { success: boolean };
}

