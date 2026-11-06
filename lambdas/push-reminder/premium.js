'use strict';

// Règle d'accès Premium côté serveur — IDENTIQUE dans chaque Lambda qui
// l'utilise (api, capture, pilotage-soir, push-*) :
// chaque Lambda est déployée comme un zip indépendant (même convention que
// expo-push.js / generateSuggestions.js). tests/premium.test.js vérifie que
// toutes les copies sont identiques.
//
// Premium = accès offert (testeurs bêta) OU abonnement non expiré.
// `cancelled` et `billing_issue` restent premium jusqu'à expiresAt : l'accès
// court jusqu'à la fin de la période payée, comme côté stores.

function isPremium(user, now = Date.now()) {
  if (!user) return false;
  if (user.complimentary === true) return true;
  const a = user.abonnement;
  if (!a || a.status === 'expired' || !a.expiresAt) return false;
  const expiresAt = Date.parse(a.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now;
}

// Vue renvoyée à l'app par GET /users/me et POST /subscription/sync.
function premiumView(user, now = Date.now()) {
  const a = user?.abonnement || null;
  const storeActive = !!a && a.status !== 'expired' && !!a.expiresAt && Date.parse(a.expiresAt) > now;
  return {
    actif:         isPremium(user, now),
    source:        storeActive ? 'store' : (user?.complimentary === true ? 'complimentary' : null),
    complimentary: user?.complimentary === true,
    status:        a ? (storeActive || a.status === 'expired' ? a.status : 'expired') : null,
    productId:     a?.productId ?? null,
    expiresAt:     a?.expiresAt ?? null,
    isTrial:       storeActive ? !!a.isTrial : false,
  };
}

function logSkipNonPremium(lambdaName, count) {
  if (count > 0) console.log(JSON.stringify({ type: 'skip_non_premium', lambda: lambdaName, count }));
}

module.exports = { isPremium, premiumView, logSkipNonPremium };
