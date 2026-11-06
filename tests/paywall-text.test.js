'use strict';

// Lot 3 — textes du paywall (règle Apple 3.1.2) calculés depuis les données store.
// Le module TypeScript est compilé à la volée vers un dossier temporaire.

const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');

let T;
beforeAll(() => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'paywall-text-'));
  execFileSync(path.join(__dirname, '../mobile/node_modules/.bin/tsc'), [
    path.join(__dirname, '../mobile/lib/paywallText.ts'),
    '--outDir', out, '--module', 'commonjs', '--target', 'es2019', '--skipLibCheck',
  ]);
  T = require(path.join(out, 'paywallText.js'));
});

const ANNUAL_IOS  = { price: 99.99, priceString: '99,99 $ US', introPrice: { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7 } };
const MONTHLY_IOS = { price: 14.99, priceString: '14,99 $ US', introPrice: { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7 } };
const ANNUAL_ANDROID = { price: 99.99, priceString: '99,99 $ US', defaultOption: { freePhase: { billingPeriod: { unit: 'DAY', value: 7 } } } };

test('essai iOS éligible : mention complète', () => {
  const trial = T.trialOf(ANNUAL_IOS, true);
  expect(trial).toEqual({ value: 7, unit: 'DAY' });
  expect(T.termsLine('annual', ANNUAL_IOS, trial))
    .toBe('7 jours gratuits, puis 99,99 $ US par an. Renouvellement automatique, annulable à tout moment.');
  expect(T.ctaLabel(trial)).toBe("Commencer l'essai gratuit");
});

test('essai Android via freePhase', () => {
  expect(T.trialOf(ANNUAL_ANDROID, null)).toEqual({ value: 7, unit: 'DAY' });
});

test("non éligible (essai déjà utilisé) : aucune mention d'essai", () => {
  const trial = T.trialOf(MONTHLY_IOS, false);
  expect(trial).toBeNull();
  expect(T.termsLine('monthly', MONTHLY_IOS, trial))
    .toBe('14,99 $ US par mois. Renouvellement automatique, annulable à tout moment.');
  expect(T.ctaLabel(trial)).toBe("S'abonner");
});

test('offre intro payante (pas gratuite) : pas présentée comme essai gratuit', () => {
  expect(T.trialOf({ price: 14.99, priceString: 'x', introPrice: { price: 0.99, periodUnit: 'MONTH', periodNumberOfUnits: 1 } })).toBeNull();
});

test('économie annuelle : 44 % avec 99,99 / 14,99', () => {
  expect(T.annualSavingsPercent(ANNUAL_IOS, MONTHLY_IOS)).toBe(44);
});

test('économie impossible à calculer : null', () => {
  expect(T.annualSavingsPercent(ANNUAL_IOS, null)).toBeNull();
  expect(T.annualSavingsPercent({ price: 200, priceString: '' }, MONTHLY_IOS)).toBeNull();
});

test('pluriels et unités', () => {
  expect(T.formatTrial({ value: 1, unit: 'WEEK' })).toBe('1 semaine');
  expect(T.formatTrial({ value: 2, unit: 'WEEK' })).toBe('2 semaines');
  expect(T.formatTrial({ value: 1, unit: 'MONTH' })).toBe('1 mois');
});

describe('statut dans Réglages', () => {
  const D = '2026-11-13T12:00:00Z';
  test.each([
    [{ isActive: true, willRenew: true,  periodType: 'TRIAL',  expirationDate: D }, false, 'Essai gratuit en cours'],
    [{ isActive: true, willRenew: false, periodType: 'TRIAL',  expirationDate: D }, false, 'Essai gratuit annulé'],
    [{ isActive: true, willRenew: true,  periodType: 'NORMAL', expirationDate: D }, false, 'Actif'],
    [{ isActive: true, willRenew: false, periodType: 'NORMAL', expirationDate: D }, false, 'Annulé'],
    [{ isActive: true, willRenew: true,  periodType: 'NORMAL', expirationDate: D, billingIssueDetectedAt: D }, false, 'Problème de paiement'],
    [{ isActive: false, willRenew: false, periodType: 'NORMAL', expirationDate: D }, false, 'Expiré'],
    [null, true, 'Accès offert (bêta)'],
    [null, false, 'Aucun abonnement'],
  ])('%j / complimentary=%s → %s', (ent, compl, title) => {
    expect(T.subscriptionStatusLabel(ent, compl).title).toBe(title);
  });
});
