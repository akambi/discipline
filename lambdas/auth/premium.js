'use strict';

// Règle d'accès Premium côté serveur — IDENTIQUE dans chaque Lambda qui
// l'utilise (api, auth, capture, pilotage-soir, push-*) :
// chaque Lambda est déployée comme un zip indépendant (même convention que
// expo-push.js / generateSuggestions.js). tests/premium.test.js vérifie que
// toutes les copies sont identiques.
//
// Premium = accès offert permanent (`complimentary: true`, testeurs bêta,
// comptes de démo) OU accès offert à durée limitée (`complimentaryUntil` dans
// le futur, codes partenaires) OU abonnement non expiré.
// `cancelled` et `billing_issue` restent premium jusqu'à expiresAt : l'accès
// court jusqu'à la fin de la période payée, comme côté stores.

function storeActive(user, now = Date.now()) {
  const a = user?.abonnement;
  if (!a || a.status === 'expired' || !a.expiresAt) return false;
  const expiresAt = Date.parse(a.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now;
}

function complimentaryUntilMs(user) {
  const until = Date.parse(user?.complimentaryUntil || '');
  return Number.isFinite(until) ? until : null;
}

function complimentaryActive(user, now = Date.now()) {
  if (!user) return false;
  if (user.complimentary === true) return true;
  const until = complimentaryUntilMs(user);
  return until !== null && until > now;
}

function isPremium(user, now = Date.now()) {
  if (!user) return false;
  return complimentaryActive(user, now) || storeActive(user, now);
}

// Vue renvoyée à l'app par GET /users/me et POST /subscription/sync.
// `complimentary` est vrai aussi pour un accès à durée limitée : les builds
// 1.3 affichent alors « Accès offert (bêta) ». Les champs complimentary* sont
// additifs (build 1.4.0 : libellé du partenaire et date de fin).
function premiumView(user, now = Date.now()) {
  const a          = user?.abonnement || null;
  const store      = storeActive(user, now);
  const compActive = complimentaryActive(user, now);
  const permanent  = user?.complimentary === true;
  const until      = complimentaryUntilMs(user);
  const actif      = store || compActive;
  return {
    actif,
    source:        store ? 'store' : (compActive ? 'complimentary' : null),
    complimentary: compActive,
    status:        a ? (store || a.status === 'expired' ? a.status : 'expired') : null,
    productId:     a?.productId ?? null,
    expiresAt:     a?.expiresAt ?? null,
    isTrial:       store ? !!a.isTrial : false,
    complimentaryPermanent: permanent,
    complimentaryUntil:     permanent || until === null ? null : user.complimentaryUntil,
    complimentaryLabel:     user?.complimentaryLabel ?? null,
    complimentaryExpiredAt: !actif && until !== null && until <= now ? user.complimentaryUntil : null,
  };
}

function logSkipNonPremium(lambdaName, count) {
  if (count > 0) console.log(JSON.stringify({ type: 'skip_non_premium', lambda: lambdaName, count }));
}

module.exports = { isPremium, premiumView, storeActive, complimentaryActive, logSkipNonPremium };
