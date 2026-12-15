'use strict';

// Contexte transmis aux prompts (priorités, suggestions, capture) — 1.5.0.
// Copie identique dans lambdas/api, lambdas/capture et lambdas/pilotage-soir
// (chaque Lambda est déployée en zip indépendant ; vérifié par
// tests/goal-context.test.js).
//
// Seuls les champs utiles au raisonnement partent dans les prompts : jamais
// rawInput, l'historique des versions ni les champs techniques.

const { promptLanguageBlock, normalizeLanguage } = require('./i18n');

const CONTRAINTE_FRESHNESS_MS = 30 * 24 * 60 * 60 * 1000;

function fresh(iso, now) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && now - t < CONTRAINTE_FRESHNESS_MS;
}

/** Réalisation telle que les prompts la voient. */
function goalForPrompt(profil, now = Date.now()) {
  if (!profil) return null;
  const g = { profilId: profil.profilId, title: (profil.title || profil.nom || profil.objectifEmotionnel || '').trim() };
  if (profil.clarifiedAt || profil.mainObstacle) {
    if (profil.deadline)     g.deadline     = profil.deadline;
    if (profil.mainObstacle) g.mainObstacle = profil.mainObstacle;
    if (profil.lever)        g.lever        = profil.lever;
    if (profil.why)          g.why          = profil.why;
  } else if (profil.contrainte && fresh(profil.contrainteDate, now)) {
    // Réalisation non clarifiée (données antérieures à la 1.5.0).
    g.mainObstacle = profil.contrainte;
  }
  if (Array.isArray(profil.nonNegociables) && profil.nonNegociables.length > 0) {
    g.nonNegociables = profil.nonNegociables;
  }
  return g;
}

// Pays déduit du fuseau, pour que les suggestions citent les bons organismes
// (jamais le PTZ français à un utilisateur du Québec).
const PAYS = {
  'America/Montreal': 'Canada (Québec)', 'America/Toronto': 'Canada (Ontario)',
  'America/Vancouver': 'Canada (Colombie-Britannique)', 'America/Edmonton': 'Canada (Alberta)',
  'America/Winnipeg': 'Canada (Manitoba)', 'America/Regina': 'Canada (Saskatchewan)',
  'America/Halifax': 'Canada (Nouvelle-Écosse)', 'America/Moncton': 'Canada (Nouveau-Brunswick)',
  'America/St_Johns': 'Canada (Terre-Neuve)',
  'America/New_York': 'États-Unis', 'America/Chicago': 'États-Unis', 'America/Denver': 'États-Unis', 'America/Los_Angeles': 'États-Unis',
  'Europe/Paris': 'France', 'Europe/Brussels': 'Belgique', 'Europe/Zurich': 'Suisse', 'Europe/Luxembourg': 'Luxembourg',
  'Africa/Porto-Novo': 'Bénin', 'Africa/Abidjan': "Côte d'Ivoire", 'Africa/Dakar': 'Sénégal', 'Africa/Lome': 'Togo',
  'Africa/Douala': 'Cameroun', 'Africa/Casablanca': 'Maroc', 'Africa/Tunis': 'Tunisie', 'Africa/Algiers': 'Algérie',
  'Africa/Kinshasa': 'RD Congo', 'Africa/Lagos': 'Nigéria', 'America/Port-au-Prince': 'Haïti',
};

function localDate(timezone, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Date du jour et pays de l'utilisateur, pour les échéances relatives et les
 * références locales. 1.6.0 : langue de l'utilisateur ('fr' par défaut).
 */
function contexteLocal(timezone, now = new Date(), langue = null) {
  const tz = timezone || 'America/Montreal';
  const ctx = { date_du_jour: localDate(tz, now), fuseau: tz };
  if (PAYS[tz]) ctx.pays = PAYS[tz];
  const l = normalizeLanguage(langue);
  if (l && l !== 'fr') ctx.langue = l;
  return ctx;
}

function contexteBlock(ctx) {
  if (!ctx) return '';
  return `\n\nContexte : nous sommes le ${ctx.date_du_jour} (fuseau ${ctx.fuseau}).${ctx.pays ? ` Pays de l'utilisateur : ${ctx.pays}. Cite uniquement des organismes, programmes et usages de ce pays, jamais ceux d'un autre.` : ''} Calcule toute échéance relative (« demain », « vendredi », « dans 2 semaines ») à partir de cette date.${promptLanguageBlock(ctx.langue)}`;
}

module.exports = { goalForPrompt, contexteLocal, contexteBlock };
