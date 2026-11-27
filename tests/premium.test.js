'use strict';

// Lot 3 — règle isPremium et cohérence des copies dans chaque Lambda.

const fs   = require('fs');
const path = require('path');
const { isPremium, premiumView } = require('../lambdas/api/premium');

const NOW    = Date.parse('2026-11-06T12:00:00Z');
const FUTURE = '2026-12-06T12:00:00Z';
const PAST   = '2026-11-01T12:00:00Z';

describe('copies de premium.js', () => {
  test('identiques dans toutes les Lambdas', () => {
    const ref = fs.readFileSync(path.join(__dirname, '../lambdas/api/premium.js'), 'utf8');
    for (const d of ['auth', 'capture', 'pilotage-soir', 'push-morning', 'push-evening', 'push-reminder', 'push-confirmation', 'goal-drift']) {
      expect(fs.readFileSync(path.join(__dirname, `../lambdas/${d}/premium.js`), 'utf8')).toBe(ref);
    }
  });
});

describe('isPremium', () => {
  test.each([
    ['aucun utilisateur', null, false],
    ['aucun abonnement', {}, false],
    ['complimentary', { complimentary: true }, true],
    ['complimentary + abonnement expiré', { complimentary: true, abonnement: { status: 'expired', expiresAt: PAST } }, true],
    ['essai en cours', { abonnement: { status: 'trial', expiresAt: FUTURE, isTrial: true } }, true],
    ['actif', { abonnement: { status: 'active', expiresAt: FUTURE } }, true],
    ['annulé, pas encore expiré', { abonnement: { status: 'cancelled', expiresAt: FUTURE } }, true],
    ['problème de paiement, pas encore expiré', { abonnement: { status: 'billing_issue', expiresAt: FUTURE } }, true],
    ['expiré (statut)', { abonnement: { status: 'expired', expiresAt: FUTURE } }, false],
    ['date dépassée', { abonnement: { status: 'active', expiresAt: PAST } }, false],
    ['sans date', { abonnement: { status: 'active' } }, false],
    ['date invalide', { abonnement: { status: 'active', expiresAt: 'n/a' } }, false],
    ['complimentary non booléen', { complimentary: 'true' }, false],
    ['complimentaryUntil futur', { complimentaryUntil: FUTURE }, true],
    ['complimentaryUntil passé', { complimentaryUntil: PAST }, false],
    ['complimentaryUntil invalide', { complimentaryUntil: 'bientôt' }, false],
    ['complimentaryUntil passé + permanent', { complimentary: true, complimentaryUntil: PAST }, true],
    ['complimentaryUntil passé + abonnement actif', { complimentaryUntil: PAST, abonnement: { status: 'active', expiresAt: FUTURE } }, true],
  ])('%s', (_, user, expected) => {
    expect(isPremium(user, NOW)).toBe(expected);
  });
});

describe('premiumView', () => {
  test('essai en cours', () => {
    expect(premiumView({ abonnement: { status: 'trial', expiresAt: FUTURE, isTrial: true, productId: 'redsignal_premium_annual' } }, NOW))
      .toEqual({
        actif: true, source: 'store', complimentary: false, status: 'trial', productId: 'redsignal_premium_annual', expiresAt: FUTURE, isTrial: true,
        complimentaryPermanent: false, complimentaryUntil: null, complimentaryLabel: null, complimentaryExpiredAt: null,
      });
  });

  test('complimentary sans abonnement', () => {
    expect(premiumView({ complimentary: true }, NOW)).toMatchObject({ actif: true, source: 'complimentary', status: null });
  });

  test('abonnement dont la date est dépassée : vu comme expiré', () => {
    expect(premiumView({ abonnement: { status: 'active', expiresAt: PAST, isTrial: true } }, NOW))
      .toMatchObject({ actif: false, source: null, status: 'expired', isTrial: false });
  });

  test('accès offert à durée limitée en cours', () => {
    expect(premiumView({ complimentaryUntil: FUTURE, complimentaryLabel: 'Énergie Cardio' }, NOW)).toMatchObject({
      actif: true, source: 'complimentary', complimentary: true, complimentaryPermanent: false,
      complimentaryUntil: FUTURE, complimentaryLabel: 'Énergie Cardio', complimentaryExpiredAt: null,
    });
  });

  test('accès offert à durée limitée expiré', () => {
    expect(premiumView({ complimentaryUntil: PAST, complimentaryLabel: 'Énergie Cardio' }, NOW)).toMatchObject({
      actif: false, source: null, complimentary: false, complimentaryUntil: PAST, complimentaryExpiredAt: PAST,
    });
  });

  test('expiré mais abonné : pas de complimentaryExpiredAt', () => {
    expect(premiumView({ complimentaryUntil: PAST, abonnement: { status: 'active', expiresAt: FUTURE } }, NOW))
      .toMatchObject({ actif: true, source: 'store', complimentaryExpiredAt: null });
  });

  test('permanent : pas de date de fin', () => {
    expect(premiumView({ complimentary: true, complimentaryUntil: FUTURE }, NOW))
      .toMatchObject({ complimentaryPermanent: true, complimentaryUntil: null });
  });
});

