'use strict';

// Langue des textes générés côté serveur (RedSignal 1.6.0, docs/SPEC-i18n.md §4).
// IDENTIQUE dans chaque Lambda qui l'utilise (api, auth, capture,
// pilotage-soir, push-*) : chaque Lambda est déployée comme un zip
// indépendant (même convention que premium.js). tests/i18n-backend.test.js
// vérifie que toutes les copies sont identiques.
//
// Règle : discipline_users.language ('fr' | 'en'). Absent = 'fr' : les
// comptes antérieurs à la 1.6.0 restent en français.

const LANGUAGES = ['fr', 'en'];
const DEFAULT_LANGUAGE = 'fr';

/** 'fr' | 'en' à partir d'une valeur libre ('en-CA', 'EN', 'fr_FR'…), ou null. */
function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const l = value.trim().toLowerCase().slice(0, 2);
  return LANGUAGES.includes(l) ? l : null;
}

/** Langue d'un utilisateur DynamoDB, 'fr' par défaut. */
function userLanguage(user) {
  return normalizeLanguage(user?.language) || DEFAULT_LANGUAGE;
}

/** Première langue de l'en-tête Accept-Language, ou null. */
function headerLanguage(headers) {
  if (!headers) return null;
  const raw = headers['accept-language'] ?? headers['Accept-Language'];
  if (typeof raw !== 'string' || !raw) return null;
  return normalizeLanguage(raw.split(',')[0]);
}

/** Première valeur reconnue parmi les candidats, sinon 'fr'. */
function pickLanguage(...candidates) {
  for (const c of candidates) {
    const l = normalizeLanguage(c);
    if (l) return l;
  }
  return DEFAULT_LANGUAGE;
}

function localeOf(lang) {
  return lang === 'en' ? 'en-CA' : 'fr-CA';
}

// ─── Textes ───────────────────────────────────────────────────────────────────

const MESSAGES = {
  fr: {
    // Notifications
    'push.morning.title':   'Tes 3 priorités du jour',
    'push.evening.title':   'Tes 3 priorités de demain',
    'push.reminder.title':  'Signal critique du jour',
    'push.ritual.title':    'Ton rituel de fin de journée',
    'push.ritual.body':     '2 minutes pour faire le bilan et vider ta tête.',
    'push.review.title':    'Ta revue de la semaine',
    'push.review.body':     '2 minutes pour faire le point sur ce qui compte.',
    'push.confirm.title':   'As-tu fait tes 3 priorités ?',
    'push.confirm.body':    'Confirme ta journée en un tap.',
    'push.circle.title':    'Nouvelle du cercle',
    'sms.ritual':           'Ton rituel de fin de journée : 2 minutes pour faire le bilan et vider ta tête. {url}',
    'sms.review':           'Ta revue de la semaine : 2 minutes pour faire le point sur ce qui compte. {url}',
    'sms.confirm':          'As-tu complété tes 3 priorités aujourd\'hui ? Confirme ici : {url}',

    // Fin d'accès offert
    'notice.title':         'RedSignal Premium',
    'notice.endsToday':     'Ton accès offert se termine aujourd\'hui.',
    'notice.endsOn':        'Ton accès offert se termine le {date}.',
    'notice.offerTrial':    'Continue avec RedSignal Premium : {days} jours d\'essai gratuit.',
    'notice.offer':         'Continue avec RedSignal Premium.',

    // Page de confirmation (apps < 1.3)
    'confirm.pageTitle':    'RedSignal — Confirmation',
    'confirm.question':     'As-tu fait tes 3 priorités ?',
    'confirm.invalidTitle': 'Lien invalide',
    'confirm.invalidBody':  'Aucun token fourni.',
    'confirm.expiredTitle': 'Lien expiré',
    'confirm.expiredBody':  'Ce lien de confirmation a expiré ou a déjà été utilisé.',
    'confirm.notYet':       'Pas encore',
    'confirm.done':         'J\'ai terminé',
    'confirm.thanksDone':   'Bravo, à demain 🙌',
    'confirm.thanksNotYet': 'Note prise, à demain 💪',
    'confirm.networkError': 'Erreur réseau — réessaie.',

    // Email de connexion
    'email.magic.subject':  'Connexion à RedSignal',
    'email.magic.hello':    'Bonjour,',
    'email.magic.intro':    'Clique sur ce lien pour te connecter à RedSignal :',
    'email.magic.button':   'Connexion à l\'app',
    'email.magic.browser':  'Ou si tu lis cet email dans un navigateur :',
    'email.magic.expires':  'Ce lien expire dans 15 minutes.',
    'email.magic.textClick': 'Clique sur : {link}',
    'email.magic.textOr':   'Ou : {link}',
    'email.magic.textExpires': 'Expire dans 15 minutes.',

    // Emails des codes partenaires
    'email.welcome.subject':   'Ton accès RedSignal est activé',
    'email.welcome.intro':     'Ton accès RedSignal Premium, offert par {label}, est activé jusqu\'au {date}.',
    'email.already.subject':   'Ton accès RedSignal',
    'email.already.intro':     'Quelqu\'un (probablement toi) a essayé d\'activer un code partenaire RedSignal avec cette adresse.',
    'email.install.iphone':    'Sur iPhone',
    'email.install.android':   'Sur Android',
    'email.install.appStore':  'Installe RedSignal depuis l\'App Store',
    'email.install.testflight': 'Installe TestFlight',
    'email.install.join':      'Ouvre ce lien pour rejoindre le test RedSignal',
    'email.install.group':     'Rejoins le groupe des testeurs',
    'email.install.optIn':     'Accepte le test',
    'email.install.play':      'Installe RedSignal depuis Google Play',
    'email.install.signIn':    'Connecte-toi dans l\'app avec cette adresse email : {email}.',
    'already.storeActive':     'Ton abonnement RedSignal Premium est déjà actif.',
    'already.permanent':       'Ton compte a déjà un accès RedSignal Premium offert, sans date de fin.',
    'already.until':           'Ton accès RedSignal Premium offert est déjà actif jusqu\'au {date}.',
    'already.redeemedLabel':   'Cette adresse a déjà utilisé un code partenaire ({label}). Un seul code partenaire peut être activé par compte.',
    'already.redeemed':        'Cette adresse a déjà utilisé un code partenaire. Un seul code partenaire peut être activé par compte.',

    // Activation d'un code partenaire (page /club)
    'redeem.invalid_email':     'Adresse email invalide.',
    'redeem.consent_required':  'Accepte la politique de confidentialité pour continuer.',
    'redeem.invalid_code':      'Ce code n\'existe pas. Vérifie l\'orthographe.',
    'redeem.unknown_code':      'Ce code n\'existe pas. Vérifie l\'orthographe.',
    'redeem.expired_code':      'Ce code n\'est plus valable (période terminée).',
    'redeem.not_yet_valid':     'Ce code n\'est pas encore valable.',
    'redeem.code_full':         'Ce code a atteint son nombre maximal d\'activations.',
    'redeem.already_active':    'Cette adresse a déjà un accès RedSignal Premium actif. On t\'a envoyé un email avec les détails.',
    'redeem.already_redeemed':  'Cette adresse a déjà utilisé un code partenaire. On t\'a envoyé un email avec les détails.',
    'redeem.too_many_attempts': 'Trop de tentatives. Réessaie dans une heure.',
  },
  en: {
    'push.morning.title':   'Your top 3 for today',
    'push.evening.title':   'Your top 3 for tomorrow',
    'push.reminder.title':  'Today\'s critical signal',
    'push.ritual.title':    'Your evening check-in',
    'push.ritual.body':     '2 minutes to wrap up your day and clear your head.',
    'push.review.title':    'Your weekly review',
    'push.review.body':     '2 minutes to check in on what matters.',
    'push.confirm.title':   'Did you get your top 3 done?',
    'push.confirm.body':    'Confirm your day in one tap.',
    'push.circle.title':    'News from your circle',
    'sms.ritual':           'Your evening check-in: 2 minutes to wrap up your day and clear your head. {url}',
    'sms.review':           'Your weekly review: 2 minutes to check in on what matters. {url}',
    'sms.confirm':          'Did you get your top 3 done today? Confirm here: {url}',

    'notice.title':         'RedSignal Premium',
    'notice.endsToday':     'Your free access ends today.',
    'notice.endsOn':        'Your free access ends on {date}.',
    'notice.offerTrial':    'Keep going with RedSignal Premium: {days}-day free trial.',
    'notice.offer':         'Keep going with RedSignal Premium.',

    'confirm.pageTitle':    'RedSignal — Check-in',
    'confirm.question':     'Did you get your top 3 done?',
    'confirm.invalidTitle': 'Invalid link',
    'confirm.invalidBody':  'No token provided.',
    'confirm.expiredTitle': 'Link expired',
    'confirm.expiredBody':  'This link has expired or was already used.',
    'confirm.notYet':       'Not yet',
    'confirm.done':         'Done',
    'confirm.thanksDone':   'Nice work, see you tomorrow 🙌',
    'confirm.thanksNotYet': 'Got it, see you tomorrow 💪',
    'confirm.networkError': 'Network error — please try again.',

    'email.magic.subject':  'Sign in to RedSignal',
    'email.magic.hello':    'Hi,',
    'email.magic.intro':    'Tap this link to sign in to RedSignal:',
    'email.magic.button':   'Open the app',
    'email.magic.browser':  'Or, if you\'re reading this in a browser:',
    'email.magic.expires':  'This link expires in 15 minutes.',
    'email.magic.textClick': 'Tap: {link}',
    'email.magic.textOr':   'Or: {link}',
    'email.magic.textExpires': 'Expires in 15 minutes.',

    'email.welcome.subject':   'Your RedSignal access is on',
    'email.welcome.intro':     'Your RedSignal Premium access, courtesy of {label}, is active until {date}.',
    'email.already.subject':   'Your RedSignal access',
    'email.already.intro':     'Someone (probably you) tried to activate a RedSignal partner code with this email address.',
    'email.install.iphone':    'On iPhone',
    'email.install.android':   'On Android',
    'email.install.appStore':  'Get RedSignal on the App Store',
    'email.install.testflight': 'Install TestFlight',
    'email.install.join':      'Open this link to join the RedSignal beta',
    'email.install.group':     'Join the testers group',
    'email.install.optIn':     'Accept the test invite',
    'email.install.play':      'Get RedSignal on Google Play',
    'email.install.signIn':    'Sign in to the app with this email address: {email}.',
    'already.storeActive':     'Your RedSignal Premium subscription is already active.',
    'already.permanent':       'Your account already has free RedSignal Premium access, with no end date.',
    'already.until':           'Your free RedSignal Premium access is already active until {date}.',
    'already.redeemedLabel':   'This address already used a partner code ({label}). Only one partner code can be activated per account.',
    'already.redeemed':        'This address already used a partner code. Only one partner code can be activated per account.',

    'redeem.invalid_email':     'Invalid email address.',
    'redeem.consent_required':  'Please accept the privacy policy to continue.',
    'redeem.invalid_code':      'This code doesn\'t exist. Check the spelling.',
    'redeem.unknown_code':      'This code doesn\'t exist. Check the spelling.',
    'redeem.expired_code':      'This code is no longer valid (the period is over).',
    'redeem.not_yet_valid':     'This code isn\'t valid yet.',
    'redeem.code_full':         'This code has reached its maximum number of activations.',
    'redeem.already_active':    'This address already has active RedSignal Premium access. We sent you an email with the details.',
    'redeem.already_redeemed':  'This address already used a partner code. We sent you an email with the details.',
    'redeem.too_many_attempts': 'Too many attempts. Try again in an hour.',
  },
};

/** Texte traduit ; repli sur le français, puis sur la clé. Variables : {nom}. */
function t(lang, key, vars = {}) {
  const table = MESSAGES[normalizeLanguage(lang) || DEFAULT_LANGUAGE];
  const s = table[key] ?? MESSAGES.fr[key];
  if (s === undefined) return key;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

// ─── Messages d'erreur de l'API ───────────────────────────────────────────────
// L'app 1.6.0 envoie Accept-Language. Sans en-tête (apps 1.5.x), le texte
// reste en français, inchangé.

const ERRORS_EN = {
  'Corps JSON invalide':                          'Invalid request.',
  'Token JWT invalide ou manquant':               'Your session has expired. Please sign in again.',
  'Route non trouvée':                            'Not found.',
  'Utilisateur introuvable':                      'Account not found.',
  'Profil introuvable':                           'Goal not found.',
  'Réalisation inconnue':                         'Goal not found.',
  'Tâche introuvable':                            'Task not found.',
  'Suggestion introuvable':                       'Suggestion not found.',
  'Suggestion déjà traitée':                      'This suggestion was already handled.',
  'Entretien introuvable':                        'Conversation not found.',
  'Entretien déjà validé':                        'This conversation was already saved.',
  'Entretien terminé':                            'This conversation is over.',
  'Aucune question en attente':                   'No question is waiting for an answer.',
  'Limite de cet entretien atteinte':             'This conversation has reached its limit.',
  'Réponse trop courte':                          'That answer is a bit short. Tell me a little more.',
  'Échéance déjà passée':                         'That date has already passed.',
  'Fonction réservée à Premium':                  'This feature is part of Premium.',
  'Aucune priorité à confirmer pour aujourd\'hui': 'No priorities to confirm today.',
  'Aucun champ à mettre à jour':                  'Nothing to update.',
  'Erreur lors de la génération des suggestions': 'Couldn\'t generate suggestions. Please try again.',
  'Erreur lors du recalcul':                      'Couldn\'t recalculate your priorities. Please try again.',
  'RevenueCat indisponible':                      'The subscription service is unavailable. Please try again.',
  'Synchronisation indisponible':                 'Sync is unavailable right now. Please try again.',
  'Événement inconnu':                            'Unknown event.',
  'Tes priorités arrivent ce soir.':              'Your priorities will be ready tonight.',
  'Tu as fait le tour pour aujourd\'hui. On reprend demain ?': 'That\'s it for today. Pick this up tomorrow?',
  'Tu as déjà 2 réalisations actives.':           'You already have 2 active goals.',
  'Tu as déjà 2 réalisations actives. Mets-en une en pause pour en ajouter une.': 'You already have 2 active goals. Pause one to add another.',
  'Je n\'ai pas pu analyser ta réponse. Réessaie dans un instant.': 'I couldn\'t process your answer. Try again in a moment.',
  'content doit être une chaîne non vide (500 caractères maximum)': 'A task needs some text (500 characters max).',
  'content est requis':                           'A task needs some text.',
  'title ne peut pas être vide':                  'A goal needs a title.',
  'Chaque réalisation doit avoir un "title" non vide': 'Every goal needs a title.',
  'phoneNumber doit être au format E.164 (ex: +15145551234)': 'Phone number must look like +15145551234.',
  'deadline doit être AAAA-MM-JJ ou null':        'Invalid date.',
  // Authentification
  'Email invalide':                               'Invalid email address.',
  'Token requis':                                 'Invalid link.',
  'Lien invalide ou déjà utilisé':                'This link is invalid or was already used.',
  'Lien expiré — demande un nouveau lien':        'This link has expired. Request a new one.',
  'Code invalide':                                'Invalid code.',
  'Trop de tentatives — réessaie dans une heure': 'Too many attempts. Try again in an hour.',
};

const ERROR_PATTERNS_EN = [
  [/^Max (\d+) (?:profils actifs autorisés|réalisations actives)/, (m, n) => `You can have up to ${n} active goals.`],
];

/** Message d'erreur dans la langue demandée (inchangé en français ou si inconnu). */
function translateError(lang, message) {
  if (normalizeLanguage(lang) !== 'en' || typeof message !== 'string') return message;
  if (ERRORS_EN[message]) return ERRORS_EN[message];
  for (const [re, fn] of ERROR_PATTERNS_EN) {
    const m = message.match(re);
    if (m) return fn(...m);
  }
  return message;
}

// ─── Dates ────────────────────────────────────────────────────────────────────

/** « 11/01 » (fr) ou « Jan 11 » (en), dans le fuseau donné. withYear : « 11/01/2027 » / « Jan 11, 2027 ». */
function formatShortDate(lang, iso, timezone = 'America/Montreal', withYear = false) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  let tz = timezone;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); } catch { tz = 'America/Montreal'; }
  if (normalizeLanguage(lang) === 'en') {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz, month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}),
    }).format(d);
  }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d).map(x => [x.type, x.value]));
  return withYear ? `${p.day}/${p.month}/${p.year}` : `${p.day}/${p.month}`;
}

// ─── Prompts (Claude) ─────────────────────────────────────────────────────────
// Les prompts restent en français. Pour un utilisateur anglophone, une
// consigne de langue est ajoutée ; rien ne change pour un utilisateur
// francophone (prompts identiques à la 1.5.x).

function promptLanguageBlock(lang) {
  if (normalizeLanguage(lang) !== 'en') return '';
  return '\n\nLangue : l\'utilisateur utilise l\'application en anglais. Rédige en anglais (naturel, direct, à la 2e personne, « you ») tous les textes destinés à l\'utilisateur, même si les données ci-dessus sont en français. Les valeurs techniques (identifiants, catégories, signaux, dates) restent inchangées.';
}

module.exports = {
  LANGUAGES, DEFAULT_LANGUAGE,
  normalizeLanguage, userLanguage, headerLanguage, pickLanguage, localeOf,
  t, translateError, formatShortDate, promptLanguageBlock,
  MESSAGES, ERRORS_EN,
};
