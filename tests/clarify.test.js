'use strict';

// lambdas/api/clarify.js — requêtes construites par le SDK 1.x (fetch intercepté).

process.env.ANTHROPIC_API_KEY = 'sk-ant-test';

const calls = [];
let nextBody;

function respondWith(data, extra = {}) {
  nextBody = {
    id: 'msg_test', type: 'message', role: 'assistant', model: extra.model || 'claude-sonnet-5-5',
    content: [{ type: 'text', text: JSON.stringify(data) }], stop_reason: extra.stop_reason || 'end_turn',
    stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
  };
}

beforeEach(() => {
  calls.length = 0;
  delete process.env.CLARIFY_MODEL;
  delete process.env.CLARITY_MODEL;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
    return new Response(JSON.stringify(nextBody), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { jest.restoreAllMocks(); jest.resetModules(); });

const QUESTION = { tour: { type: 'question', question: 'Quel type de maison, et dans quelle ville ?', options: [], cible: 'resultat', clarity: 'vague' } };
const SYNTHESE = { tour: { type: 'synthese', clarity: 'precis', synthese: {
  title: 'Acheter un condo à Montréal d\'ici juin 2028', why: 'Avoir un chez-moi',
  mainObstacle: 'Mise de fonds de 40 000 $ manquante', lever: 'Épargner 1 000 $/mois', deadline: '2028-06-30',
} } };

test('modèle par défaut claude-sonnet-5-5, effort low, sortie structurée et repli serveur', async () => {
  respondWith(QUESTION);
  const { nextTurn } = require('../lambdas/api/clarify');
  const res = await nextTurn({ mode: 'onboarding', reponse: 'Acheter maison. Contrainte : financement' });

  expect(res.tour).toMatchObject({ type: 'question', numero: 1, cible: 'resultat', clarity: 'vague' });
  const [c] = calls;
  expect(c.body.model).toBe('claude-sonnet-5-5');
  expect(c.body.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } });
  expect(c.body.fallbacks).toBe('default');
  expect(c.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
  expect(c.body).not.toHaveProperty('thinking');
  expect(c.body.messages[0].content).toContain('<reponse_utilisateur>');
  expect(c.body.messages[0].content).toContain('"relances_restantes": 3');
});

test('CLARIFY_MODEL change le modèle de l\'entretien', async () => {
  process.env.CLARIFY_MODEL = 'claude-opus-5-5';
  respondWith(QUESTION, { model: 'claude-opus-5-5' });
  const { nextTurn } = require('../lambdas/api/clarify');
  await nextTurn({ mode: 'nouvelle', reponse: 'x' });
  expect(calls[0].body.model).toBe('claude-opus-5-5');
});

test('3 relances faites : le schéma n\'autorise plus de question', async () => {
  respondWith(SYNTHESE);
  const { nextTurn } = require('../lambdas/api/clarify');
  const res = await nextTurn({ mode: 'onboarding', relancesFaites: 3, reponse: 'je ne sais pas' });
  expect(res.tour.type).toBe('synthese');
  expect(res.tour.synthese.deadline).toBe('2028-06-30');
  const variants = calls[0].body.output_config.format.schema.properties.tour.anyOf;
  expect(JSON.stringify(variants)).not.toContain('"question"');
});

test('mode verification : 2 relances au maximum', async () => {
  respondWith(SYNTHESE);
  const { nextTurn } = require('../lambdas/api/clarify');
  await nextTurn({ mode: 'verification', relancesFaites: 2, reponse: 'x' });
  expect(calls[0].body.messages[0].content).toContain('"relances_restantes": 0');
});

test('options limitées à 3, échéance invalide ramenée à null', async () => {
  respondWith({ tour: { ...QUESTION.tour, options: ['a', 'b', 'c', 'd'] } });
  const { nextTurn } = require('../lambdas/api/clarify');
  expect((await nextTurn({ mode: 'onboarding', reponse: 'x' })).tour.options).toEqual(['a', 'b', 'c']);

  respondWith({ tour: { ...SYNTHESE.tour, synthese: { ...SYNTHESE.tour.synthese, deadline: 'juin 2028' } } });
  expect((await nextTurn({ mode: 'onboarding', reponse: 'x' })).tour.synthese.deadline).toBeNull();
});

test('refus : erreur ClarifyError refusal', async () => {
  respondWith({}, { stop_reason: 'refusal' });
  const { nextTurn, ClarifyError } = require('../lambdas/api/clarify');
  await expect(nextTurn({ mode: 'onboarding', reponse: 'x' })).rejects.toMatchObject({ name: 'ClarifyError', code: 'refusal' });
  expect(ClarifyError).toBeDefined();
});

test('évaluation de clarté : claude-haiku-5-5 sans repli serveur, CLARITY_MODEL respecté', async () => {
  respondWith({ clarity: 'vague', manque: ['resultat', 'obstacle'] }, { model: 'claude-haiku-5-5' });
  const { evaluateClarity } = require('../lambdas/api/clarify');
  const res = await evaluateClarity({ nom: 'Acheter maison', contrainte: 'financement' });
  expect(res).toMatchObject({ clarity: 'vague', manque: ['resultat', 'obstacle'] });
  expect(calls[0].body.model).toBe('claude-haiku-5-5');
  expect(calls[0].body).not.toHaveProperty('fallbacks');
  expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');

  process.env.CLARITY_MODEL = 'claude-sonnet-5-5';
  jest.resetModules();
  respondWith({ clarity: 'correct', manque: [] });
  await require('../lambdas/api/clarify').evaluateClarity({ nom: 'x' });
  expect(calls[1].body.model).toBe('claude-sonnet-5-5');
});

test('date du jour (fuseau de l\'utilisateur) envoyée ; échéance passée ramenée à null', async () => {
  respondWith({ tour: { ...SYNTHESE.tour, synthese: { ...SYNTHESE.tour.synthese, deadline: '2025-12-31' } } });
  const { nextTurn } = require('../lambdas/api/clarify');
  const res = await nextTurn({ mode: 'onboarding', reponse: 'x', timezone: 'America/Montreal', now: new Date('2026-11-27T03:00:00Z') });
  expect(calls[0].body.messages[0].content).toContain('"date_du_jour": "2026-11-26"');
  expect(res.tour.synthese.deadline).toBeNull();
});

test('titre trop long coupé au dernier mot entier', async () => {
  const long = 'Lancer mon traiteur de cuisine béninoise pour événements avec 5 clients réguliers d\'ici septembre 2027';
  respondWith({ tour: { ...SYNTHESE.tour, synthese: { ...SYNTHESE.tour.synthese, title: long } } });
  const { nextTurn } = require('../lambdas/api/clarify');
  const { title } = (await nextTurn({ mode: 'onboarding', reponse: 'x' })).tour.synthese;
  expect(title.length).toBeLessThanOrEqual(91);
  expect(title).toMatch(/réguliers…$|d'ici…$/);
});
