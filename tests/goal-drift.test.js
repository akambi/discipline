'use strict';

// discipline-goal-drift (1.5.0) et copies de goalContext.js.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const fs = require('fs');
const path = require('path');
const { mockClient } = require('aws-sdk-client-mock');
const { createFakeDynamo } = require('./helpers/fakeDynamo');

const DAY = 86400e3;
const NOW = Date.parse('2026-11-25T15:00:00Z'); // mercredi
const iso = days => new Date(NOW - days * DAY).toISOString();
const date = days => new Date(NOW - days * DAY).toISOString().slice(0, 10);
const USER = { userId: 'u', timezone: 'UTC', complimentary: true, actif: true };

describe('computeDrift', () => {
  const { computeDrift, shouldWriteCard } = require('../lambdas/goal-drift/index');
  const P = { profilId: 'p', actif: true, priorite: 1, createdAt: iso(30) };

  test('aucun signal : réalisation qui avance', () => {
    const tasks = [{ taskId: 't', profilLie: 'p', statut: 'en_cours', createdAt: iso(2) }];
    const out = computeDrift({ user: USER, profils: [P], tasks, signauxItems: [{ date: date(1), signaux: [{ taskId: 't' }] }], now: NOW });
    expect(out.size).toBe(0);
  });

  test('priorité non terminée depuis 7 jours et aucune capture depuis 14 jours', () => {
    const tasks = [{ taskId: 't', profilLie: 'p', statut: 'en_cours', createdAt: iso(20) }];
    const out = computeDrift({ user: USER, profils: [P], tasks, signauxItems: [{ date: date(8), signaux: [{ taskId: 't' }] }], now: NOW });
    expect(out.get('p').signaux).toEqual(['priorite_bloquee', 'aucune_capture']);
    expect(out.get('p').joursSansAvancer).toBe(30);
  });

  test('priorité de 6 jours : pas encore bloquée', () => {
    const tasks = [{ taskId: 't', profilLie: 'p', statut: 'en_cours', createdAt: iso(3) }];
    const out = computeDrift({ user: USER, profils: [P], tasks, signauxItems: [{ date: date(6), signaux: [{ taskId: 't' }] }], now: NOW });
    expect(out.size).toBe(0);
  });

  test('rituel sauté 3 fois de suite et plus de 3 recalculs : attribués à la dominante', () => {
    const S = { ...P, profilId: 's', priorite: 2 };
    const user = {
      ...USER,
      rituelJournal: { [date(0)]: 'propose', [date(1)]: 'propose', [date(2)]: 'propose', [date(3)]: 'propose', [date(4)]: 'termine' },
      recalculs: [iso(1), iso(2), iso(3), iso(4)],
    };
    const tasks = [{ taskId: 'a', profilLie: 'p', statut: 'en_cours', createdAt: iso(1) }, { taskId: 'b', profilLie: 's', statut: 'en_cours', createdAt: iso(1) }];
    const out = computeDrift({ user, profils: [P, S], tasks, signauxItems: [], now: NOW });
    expect(out.get('p').signaux).toEqual(['rituel_saute', 'recalculs']);
    expect(out.has('s')).toBe(false);
  });

  test('rituel terminé dans les 3 derniers jours : pas de signal', () => {
    const user = { ...USER, rituelJournal: { [date(1)]: 'propose', [date(2)]: 'termine', [date(3)]: 'propose' } };
    const out = computeDrift({ user, profils: [P], tasks: [{ taskId: 'a', profilLie: 'p', statut: 'en_cours', createdAt: iso(1) }], signauxItems: [], now: NOW });
    expect(out.size).toBe(0);
  });

  test('réalisation récente ou en pause : ignorée', () => {
    const out = computeDrift({ user: USER, profils: [{ ...P, createdAt: iso(3) }, { ...P, profilId: 'z', actif: false }], tasks: [], signauxItems: [], now: NOW });
    expect(out.size).toBe(0);
  });

  test('carte : au plus une fois tous les 7 jours, jamais sur une carte non traitée ni le jour de revue', () => {
    expect(shouldWriteCard({ ...P }, USER, NOW)).toBe(true);
    expect(shouldWriteCard({ ...P, driftCardAt: iso(3) }, USER, NOW)).toBe(false);
    expect(shouldWriteCard({ ...P, driftCardAt: iso(8) }, USER, NOW)).toBe(true);
    expect(shouldWriteCard({ ...P, driftCard: { signaux: [] } }, USER, NOW)).toBe(false);
    expect(shouldWriteCard({ ...P }, { ...USER, jourRevue: 3 }, NOW)).toBe(false); // mercredi
  });
});

describe('handler', () => {
  test('pose driftCard pour les premium seulement, journalise drift_detected', async () => {
    jest.resetModules();
    const lib = require('../lambdas/goal-drift/node_modules/@aws-sdk/lib-dynamodb');
    const db = createFakeDynamo();
    db.install(mockClient(lib.DynamoDBDocumentClient), lib);
    const old = new Date(Date.now() - 30 * DAY).toISOString();
    db.put('discipline_users', { userId: 'u', timezone: 'UTC', complimentary: true, actif: true, jourRevue: (new Date().getUTCDay() + 1) % 7 });
    db.put('discipline_users', { userId: 'free', timezone: 'UTC', actif: true });
    db.put('discipline_profils', { userId: 'u', profilId: 'p', actif: true, priorite: 1, createdAt: old });
    db.put('discipline_profils', { userId: 'free', profilId: 'q', actif: true, priorite: 1, createdAt: old });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const res = await require('../lambdas/goal-drift/index').handler({});
    expect(res).toEqual({ processed: 1, cards: 1 });
    expect(db.get('discipline_profils', { userId: 'u', profilId: 'p' }).driftCard).toMatchObject({ signaux: ['aucune_capture'], joursSansAvancer: 30 });
    expect(db.get('discipline_profils', { userId: 'free', profilId: 'q' }).driftCard).toBeUndefined();
    const logged = logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } }).filter(Boolean);
    expect(logged.filter(l => l.event === 'drift_detected')).toEqual([expect.objectContaining({ signal: 'aucune_capture', userId: 'u' })]);

    // Second passage le même jour : pas de nouvelle carte.
    expect((await require('../lambdas/goal-drift/index').handler({})).cards).toBe(0);
    logSpy.mockRestore();
  });
});

describe('goalContext', () => {
  test('copies identiques dans api, capture et pilotage-soir', () => {
    const ref = fs.readFileSync(path.join(__dirname, '../lambdas/api/goalContext.js'), 'utf8');
    for (const d of ['capture', 'pilotage-soir']) {
      expect(fs.readFileSync(path.join(__dirname, `../lambdas/${d}/goalContext.js`), 'utf8')).toBe(ref);
    }
    expect(fs.readFileSync(path.join(__dirname, '../lambdas/pilotage-soir/generateSuggestions.js'), 'utf8'))
      .toBe(fs.readFileSync(path.join(__dirname, '../lambdas/api/generateSuggestions.js'), 'utf8'));
  });

  test('projection : jamais rawInput ni historique ; contrainte fraîche en repli', () => {
    const { goalForPrompt, contexteLocal } = require('../lambdas/api/goalContext');
    const g = goalForPrompt({
      profilId: 'p', title: 'Acheter un condo', why: 'stabilité', deadline: '2028-06-30', mainObstacle: 'mise de fonds',
      lever: 'épargner', clarifiedAt: 'x', rawInput: 'SECRET', versions: [{}], userId: 'u', nonNegociables: [],
    });
    expect(g).toEqual({ profilId: 'p', title: 'Acheter un condo', why: 'stabilité', deadline: '2028-06-30', mainObstacle: 'mise de fonds', lever: 'épargner' });
    expect(goalForPrompt({ profilId: 'q', nom: 'Achat maison', contrainte: 'financement', contrainteDate: new Date().toISOString() }))
      .toEqual({ profilId: 'q', title: 'Achat maison', mainObstacle: 'financement' });
    expect(goalForPrompt({ profilId: 'q', nom: 'Achat maison', contrainte: 'financement', contrainteDate: '2020-01-01' }))
      .toEqual({ profilId: 'q', title: 'Achat maison' });
    expect(contexteLocal('America/Montreal', new Date('2026-11-27T03:00:00Z'))).toEqual({ date_du_jour: '2026-11-26', fuseau: 'America/Montreal', pays: 'Canada (Québec)' });
  });
});
