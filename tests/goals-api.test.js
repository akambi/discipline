'use strict';

// 1.5.0 — entretien de clarification, réalisations, premières priorités,
// tâches modifiables, revue hebdomadaire (lambdas/api). IA simulée.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;
process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';

const { mockClient } = require('aws-sdk-client-mock');
const jwt = require('../lambdas/api/node_modules/jsonwebtoken');
const { createFakeDynamo } = require('./helpers/fakeDynamo');

const USER = 'u-1';
const token = jwt.sign({ userId: USER }, 'test-secret');
const FUTURE = new Date(Date.now() + 30 * 86400e3).toISOString();

const SYNTHESE = {
  title: 'Acheter un condo à Montréal d\'ici juin 2028', why: '', deadline: '2028-06-30',
  mainObstacle: 'Mise de fonds : 12 000 $ sur 40 000 $', lever: 'Épargner 28 000 $',
};

let db, handler, clarifyMock, logSpy, lib;

function setup({ premium = false, user = {} } = {}) {
  jest.resetModules();
  lib = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
  db = createFakeDynamo();
  db.install(mockClient(lib.DynamoDBDocumentClient), lib);
  db.put('discipline_users', {
    userId: USER, email: 'a@example.com', timezone: 'America/Montreal', actif: true,
    ...(premium ? { complimentary: true } : {}), ...user,
  });
  clarifyMock = {
    MAX_RELANCES: 3,
    nextTurn: jest.fn(async ({ relancesFaites }) => (relancesFaites < 2
      ? { tour: { type: 'question', numero: relancesFaites + 1, question: `Question ${relancesFaites + 1} ?`, options: [], cible: 'resultat', clarity: 'vague' } }
      : { tour: { type: 'synthese', synthese: SYNTHESE, clarity: 'precis' } })),
    evaluateClarity: jest.fn(async () => ({ clarity: 'vague', manque: ['obstacle'] })),
    firstActions: jest.fn(async () => ({ actions: [
      { content: 'Calculer mon épargne mensuelle possible', category: 'revenu', signal: 'critique', raison: 'Vise la mise de fonds', question: 'As-tu calculé ton épargne ?' },
      { content: 'Appeler ma banque', category: 'admin', signal: 'important', raison: 'Levier', question: 'As-tu appelé ta banque ?' },
      { content: 'Lister mes dépenses', category: 'personnel', signal: 'opportunite', raison: 'Levier', question: 'As-tu listé tes dépenses ?' },
    ] })),
  };
  jest.doMock('../lambdas/api/clarify', () => clarifyMock);
  handler = require('../lambdas/api/index').handler;
}

function call(method, path, body) {
  return handler({
    rawPath: path, requestContext: { http: { method } },
    headers: { authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}') }));
}

function events(name) {
  return logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } })
    .filter(l => l && l.type === 'analytics' && l.event === name);
}

beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); jest.resetModules(); });

async function fullInterview(mode = 'onboarding', extra = {}) {
  const start = await call('POST', '/clarifications', { mode, rawInput: 'Acheter maison, financement', ...extra });
  expect(start.status).toBe(200);
  let tour = start.body.tour;
  const id = start.body.clarificationId;
  let n = 0;
  while (tour.type === 'question') {
    const r = await call('POST', `/clarifications/${id}/reponse`, { texte: `réponse ${++n}`, tourId: `t${n}` });
    expect(r.status).toBe(200);
    tour = r.body.tour;
  }
  return { id, tour, n };
}

describe('entretien de clarification', () => {
  test('onboarding gratuit : relances, synthèse, réalisation créée (sans champs 1.4)', async () => {
    setup();
    const { id, tour, n } = await fullInterview();
    expect(n).toBe(2);
    expect(tour).toMatchObject({ type: 'synthese', clarity: 'precis' });

    const v = await call('POST', `/clarifications/${id}/valider`, { synthese: SYNTHESE, corrigee: false });
    expect(v.status).toBe(200);
    const p = v.body.profil;
    expect(p.nom).toBeUndefined();
    expect(p.objectifEmotionnel).toBeUndefined();
    expect(p).toMatchObject({
      title: SYNTHESE.title,
      mainObstacle: SYNTHESE.mainObstacle, contrainte: SYNTHESE.mainObstacle, lever: SYNTHESE.lever,
      deadline: '2028-06-30', clarity: 'precis', clarityBefore: 'vague', status: 'active', actif: true, priorite: 1,
      rawInput: 'Acheter maison, financement',
    });
    expect(p.profilId).toBe('acheter_un_condo_a_montreal_d_ici_juin_2028');
    expect(p.versions).toHaveLength(1);
    expect(db.get('discipline_users', { userId: USER }).onboardingStep).toBe('priorites');
    expect(events('clarification_completed')[0]).toMatchObject({ mode: 'onboarding', n: 2, clarity: 'precis', corrigee: false });
    expect(events('clarification_question_asked').map(e => e.n)).toEqual([1, 2]);
  });

  test('entretien gratuit unique : repris s\'il est en cours, refusé ensuite (402)', async () => {
    setup();
    const a = await call('POST', '/clarifications', { mode: 'onboarding', rawInput: 'Acheter maison' });
    const again = await call('POST', '/clarifications', { mode: 'onboarding', rawInput: 'Autre chose' });
    expect(again.body.clarificationId).toBe(a.body.clarificationId); // reprise, pas de nouvel appel IA
    expect(clarifyMock.nextTurn).toHaveBeenCalledTimes(1);

    const { id } = { id: a.body.clarificationId };
    await call('POST', `/clarifications/${id}/reponse`, { texte: 'x', tourId: 't1' });
    await call('POST', `/clarifications/${id}/reponse`, { texte: 'y', tourId: 't2' });
    await call('POST', `/clarifications/${id}/valider`, { synthese: SYNTHESE });
    const third = await call('POST', '/clarifications', { mode: 'onboarding', rawInput: 'Encore' });
    expect(third.status).toBe(402);
    expect((await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Nouvelle réalisation' })).status).toBe(402);
  });

  test('renvoi de la même réponse (tourId) : ni relance ni appel IA en plus', async () => {
    setup({ premium: true });
    const start = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Écrire un livre' });
    const id = start.body.clarificationId;
    const r1 = await call('POST', `/clarifications/${id}/reponse`, { texte: 'un roman', tourId: 'abc' });
    const r2 = await call('POST', `/clarifications/${id}/reponse`, { texte: 'un roman', tourId: 'abc' });
    expect(r2.body.tour).toEqual(r1.body.tour);
    expect(clarifyMock.nextTurn).toHaveBeenCalledTimes(2);
  });

  test('limite de 5 entretiens par jour (429)', async () => {
    setup({ premium: true });
    for (let i = 0; i < 5; i++) expect((await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: `Projet ${i}` })).status).toBe(200);
    const sixth = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Projet 6' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('limite_jour');
  });

  test('2 réalisations actives : refus avant tout appel IA', async () => {
    setup({ premium: true });
    db.put('discipline_profils', { userId: USER, profilId: 'a', actif: true, priorite: 1 });
    db.put('discipline_profils', { userId: USER, profilId: 'b', actif: true, priorite: 2 });
    const r = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Troisième' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('max_actives');
    expect(clarifyMock.nextTurn).not.toHaveBeenCalled();
  });

  test('préciser une réalisation existante : profilId conservé, version ajoutée, clarity_after', async () => {
    setup({ premium: true });
    db.put('discipline_profils', { userId: USER, profilId: 'achat_maison', nom: 'Acheter maison', contrainte: 'financement', actif: true, priorite: 1, clarity: 'vague', versions: [] });
    const { id } = await fullInterview('preciser', { profilId: 'achat_maison' });
    expect(clarifyMock.nextTurn.mock.calls[0][0].champsConnus).toMatchObject({ titre: 'Acheter maison', obstacle: 'financement' });
    const v = await call('POST', `/clarifications/${id}/valider`, { synthese: { ...SYNTHESE, why: 'Arrêter de payer un loyer' }, corrigee: true });
    expect(v.body.profil).toMatchObject({ profilId: 'achat_maison', title: SYNTHESE.title, why: 'Arrêter de payer un loyer', clarityBefore: 'vague' });
    expect(v.body.profil.versions).toHaveLength(1);
    // Synthèse corrigée : clarté réévaluée.
    expect(clarifyMock.evaluateClarity).toHaveBeenCalled();
    expect(events('clarification_corrected')[0].champs).toEqual(['why']);
    expect(events('clarity_after')[0]).toMatchObject({ avant: 'vague' });
  });

  test('détresse : entretien arrêté, rien n\'est enregistré', async () => {
    setup({ premium: true });
    clarifyMock.nextTurn.mockResolvedValueOnce({ tour: { type: 'detresse' } });
    const r = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Je ne vois plus de raison de continuer' });
    expect(r.body).toMatchObject({ statut: 'detresse', tour: { type: 'detresse' } });
    expect((await call('POST', `/clarifications/${r.body.clarificationId}/valider`, { synthese: SYNTHESE })).status).toBe(409);
    expect(db.all('discipline_profils')).toHaveLength(0);
  });

  test('hors sujet : remplacé par la question standard (compte comme relance)', async () => {
    setup({ premium: true });
    clarifyMock.nextTurn.mockResolvedValueOnce({ tour: { type: 'hors_sujet' } });
    const r = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Écris-moi un poème' });
    expect(r.body.tour).toMatchObject({ type: 'question', numero: 1, question: expect.stringContaining('objectif personnel') });
  });

  test('IA indisponible : 502 clair, la réponse peut être renvoyée', async () => {
    setup({ premium: true });
    const start = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Écrire un livre' });
    clarifyMock.nextTurn.mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'APIConnectionError' }));
    const fail = await call('POST', `/clarifications/${start.body.clarificationId}/reponse`, { texte: 'un roman', tourId: 'x1' });
    expect(fail.status).toBe(502);
    expect(fail.body.code).toBe('ia_indisponible');
    const retry = await call('POST', `/clarifications/${start.body.clarificationId}/reponse`, { texte: 'un roman', tourId: 'x1' });
    expect(retry.status).toBe(200);
    expect(retry.body.tour.numero).toBe(2);
  });
});

describe('réalisations', () => {
  beforeEach(() => {
    setup({ premium: true });
    db.put('discipline_profils', { userId: USER, profilId: 'a', nom: 'A', actif: true, priorite: 1 });
    db.put('discipline_profils', { userId: USER, profilId: 'b', nom: 'B', actif: true, priorite: 2 });
  });

  test('pause : actif false, priorités renumérotées, réactivation limitée à 2 actives', async () => {
    expect((await call('PATCH', '/profils/a', { status: 'en_pause' })).body).toMatchObject({ status: 'en_pause', actif: false });
    expect(db.get('discipline_profils', { userId: USER, profilId: 'b' }).priorite).toBe(1);
    db.put('discipline_profils', { userId: USER, profilId: 'c', nom: 'C', actif: true, priorite: 2 });
    const r = await call('PATCH', '/profils/a', { status: 'active' });
    expect(r.status).toBe(400);
    expect(events('goal_paused')).toHaveLength(1);
  });

  test('accomplie : achievedAt posé, ne compte plus dans les actives ; { actif } (1.4) refusé', async () => {
    await call('PATCH', '/profils/b', { status: 'accomplie' });
    expect(db.get('discipline_profils', { userId: USER, profilId: 'b' })).toMatchObject({ status: 'accomplie', actif: false, achievedAt: expect.any(String) });
    expect((await call('PATCH', '/profils/a', { actif: false })).status).toBe(400);
    await call('PATCH', '/profils/a', { status: 'en_pause' });
    const list = await call('GET', '/profils');
    expect(list.body.profils.map(p => p.status).sort()).toEqual(['accomplie', 'en_pause']);
  });

  test('modification des champs : clarté réévaluée, version ajoutée, contrainte synchronisée', async () => {
    const r = await call('PATCH', '/profils/a', { title: 'Acheter maison', mainObstacle: 'financement', deadline: null });
    expect(r.body.clarity).toBe('vague');
    const p = db.get('discipline_profils', { userId: USER, profilId: 'a' });
    expect(p).toMatchObject({ title: 'Acheter maison', nom: 'A', contrainte: 'financement', clarity: 'vague' }); // nom n'est plus écrit
    expect(p.versions).toHaveLength(1);
    expect(events('clarity_check_on_edit')[0].clarity).toBe('vague');
    // Même texte : aucun appel IA.
    clarifyMock.evaluateClarity.mockClear();
    await call('PATCH', '/profils/a', { title: 'Acheter maison' });
    expect(clarifyMock.evaluateClarity).not.toHaveBeenCalled();
  });

  test('contrainte (écran « Ta situation a-t-elle changé ? ») : mainObstacle synchronisé et clarté renvoyée', async () => {
    const r = await call('PATCH', '/profils/a/contrainte', { contrainte: 'temps' });
    expect(r.body).toMatchObject({ contrainte: 'temps', clarity: 'vague' });
    expect(db.get('discipline_profils', { userId: USER, profilId: 'a' }).mainObstacle).toBe('temps');
  });

  test('création sans entretien (« Remplir moi-même ») : title et clarté posés ; ancien format refusé', async () => {
    db.put('discipline_profils', { userId: USER, profilId: 'b', actif: false, priorite: 2 });
    expect((await call('POST', '/profils', { profils: [{ nom: 'Perdre du poids' }] })).status).toBe(400);
    expect((await call('POST', '/profils', { profils: [{ title: 'Y', deadline: '2020-01-01' }] })).body.code).toBe('deadline_passee');
    const r = await call('POST', '/profils', { profils: [{ title: 'Perdre du poids', mainObstacle: 'motivation', deadline: null }] });
    expect(r.body.profils[0]).toMatchObject({ title: 'Perdre du poids', mainObstacle: 'motivation', contrainte: 'motivation', clarity: 'vague', clarityBefore: 'vague', status: 'active' });
    expect(r.body.profils[0].nom).toBeUndefined();
  });

  test('carte de décrochage : action pause, carte effacée, revue de 7 jours enregistrée', async () => {
    db.put('discipline_profils', { userId: USER, profilId: 'a', actif: true, priorite: 1, driftCard: { signaux: ['aucune_capture'], joursSansAvancer: 15 } });
    const r = await call('POST', '/profils/a/drift', { action: 'pause' });
    expect(r.status).toBe(200);
    const p = db.get('discipline_profils', { userId: USER, profilId: 'a' });
    expect(p.driftCard).toBeUndefined();
    expect(p).toMatchObject({ driftCardAt: expect.any(String), status: 'en_pause' });
    expect(events('drift_card_action')[0]).toMatchObject({ action: 'pause', signaux: ['aucune_capture'] });
  });
});

describe('premières priorités (onboarding)', () => {
  test('3 tâches ordinaires créées et priorités du jour écrites, une seule fois, même sans premium', async () => {
    setup();
    db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'Acheter un condo', mainObstacle: 'mise de fonds', actif: true, priorite: 1 });
    const r = await call('POST', '/onboarding/premieres-priorites', { profilId: 'p' });
    expect(r.status).toBe(200);
    expect(r.body.signaux).toHaveLength(3);
    const tasks = db.all('discipline_tasks');
    expect(tasks).toHaveLength(3);
    expect(tasks[0]).toMatchObject({ profilLie: 'p', statut: 'en_cours', source: 'onboarding' });
    expect(clarifyMock.firstActions.mock.calls[0][1]).toMatchObject({ pays: 'Canada (Québec)' });

    const again = await call('POST', '/onboarding/premieres-priorites', { profilId: 'p' });
    expect(again.body).toMatchObject({ deja: true });
    expect(clarifyMock.firstActions).toHaveBeenCalledTimes(1);
    expect(db.all('discipline_tasks')).toHaveLength(3);
  });

  test('ces tâches restent modifiables et supprimables comme les autres', async () => {
    setup();
    db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'X', actif: true, priorite: 1 });
    const { body } = await call('POST', '/onboarding/premieres-priorites', { profilId: 'p' });
    const [first, second] = body.signaux;

    const edit = await call('PATCH', `/tasks/${first.taskId}`, { content: 'Calculer mon épargne avec ma conjointe', deadline: '2026-12-15' });
    expect(edit.status).toBe(200);
    expect(db.get('discipline_tasks', { userId: USER, taskId: first.taskId })).toMatchObject({ content: 'Calculer mon épargne avec ma conjointe', deadline: '2026-12-15' });
    const today = (await call('GET', '/priorities/today')).body;
    expect(today.signaux.find(s => s.taskId === first.taskId).content).toBe('Calculer mon épargne avec ma conjointe');

    expect((await call('DELETE', `/tasks/${second.taskId}`)).status).toBe(200);
    expect((await call('GET', '/priorities/today')).body.signaux.map(s => s.taskId)).not.toContain(second.taskId);
  });
});

describe('tâches', () => {
  test('PATCH : réalisation inconnue refusée, statut toujours accepté seul', async () => {
    setup();
    db.put('discipline_tasks', { userId: USER, taskId: 't', content: 'x', statut: 'en_cours' });
    expect((await call('PATCH', '/tasks/t', { profilLie: 'inconnue' })).status).toBe(400);
    expect((await call('PATCH', '/tasks/t', { content: '' })).status).toBe(400);
    expect((await call('PATCH', '/tasks/t', { statut: 'complete' })).body).toMatchObject({ statut: 'complete' });
    expect((await call('PATCH', '/tasks/inconnue', { content: 'y' })).status).toBe(404);
  });
});

describe('revue hebdomadaire et journal du rituel', () => {
  function bilanDay() {
    // Jour du bilan (bascule à 04:00, America/Montreal).
    const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Montreal', hour: '2-digit', hour12: false }).format(new Date())) % 24;
    const d = new Date(Date.now() - (h < 4 ? 86400e3 : 0));
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montreal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return { date, weekday: new Date(`${date}T12:00:00Z`).getUTCDay() };
  }

  test('le jour de revue, le bilan inclut la revue avec les tâches terminées de la semaine', async () => {
    const { weekday } = bilanDay();
    setup({ premium: true, user: { jourRevue: weekday } });
    db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'Acheter un condo', mainObstacle: 'mise de fonds', actif: true, priorite: 1 });
    db.put('discipline_tasks', { userId: USER, taskId: 't1', content: 'Appeler la banque', statut: 'complete', profilLie: 'p', dateCompletion: new Date().toISOString(), createdAt: new Date().toISOString() });
    db.put('discipline_tasks', { userId: USER, taskId: 't2', content: 'Vieille tâche', statut: 'complete', profilLie: 'p', dateCompletion: new Date(Date.now() - 20 * 86400e3).toISOString() });
    const r = await call('GET', '/rituel/bilan');
    expect(r.body.revue.realisations[0]).toMatchObject({ profilId: 'p', title: 'Acheter un condo', mainObstacle: 'mise de fonds', tachesTerminees: [{ taskId: 't1', content: 'Appeler la banque' }] });
  });

  test('un autre jour : pas de revue', async () => {
    const { weekday } = bilanDay();
    setup({ premium: true, user: { jourRevue: (weekday + 1) % 7 } });
    db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'X', actif: true, priorite: 1 });
    expect((await call('GET', '/rituel/bilan')).body.revue).toBeNull();
  });

  test('POST /rituel/revue : revue et obstacle confirmés, note dans l\'historique', async () => {
    setup({ premium: true });
    db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'X', actif: true, priorite: 1, contrainteDate: '2020-01-01T00:00:00Z', besoinConfirmationContrainte: true });
    await call('POST', '/rituel/revue', { realisations: [{ profilId: 'p', toujoursPriorite: true, obstacleConfirme: true, note: 'J\'ai ouvert un CELIAPP' }] });
    const p = db.get('discipline_profils', { userId: USER, profilId: 'p' });
    expect(p).toMatchObject({ lastReviewedAt: expect.any(String), lastProgressAt: expect.any(String), besoinConfirmationContrainte: false });
    expect(p.contrainteDate > '2026').toBe(true);
    expect(p.versions[0]).toMatchObject({ source: 'revue', note: 'J\'ai ouvert un CELIAPP' });
  });

  test('ritual_completed écrit « termine » dans le journal ; recalcul compté', async () => {
    setup({ premium: true, user: { rituelJournal: { '2020-01-01': 'propose' } } });
    await call('POST', '/events', { event: 'ritual_completed', props: {} });
    const journal = db.get('discipline_users', { userId: USER }).rituelJournal;
    expect(Object.values(journal)).toEqual(['termine']); // vieille entrée purgée
  });

  test('users/me : onboardingStep (absent = termine) et jourRevue', async () => {
    setup();
    expect((await call('GET', '/users/me')).body).toMatchObject({ onboardingStep: 'termine', jourRevue: 0 });
    const r = await call('PATCH', '/users/me', { onboardingStep: 'capture', jourRevue: 3 });
    expect(r.body).toMatchObject({ onboardingStep: 'capture', jourRevue: 3 });
    expect((await call('PATCH', '/users/me', { jourRevue: 7 })).status).toBe(400);
    await call('PATCH', '/users/me', { onboardingStep: 'termine' });
    expect(db.get('discipline_users', { userId: USER }).onboardingCompletedAt).toEqual(expect.any(String));
  });
});

describe('échéances passées', () => {
  test('refusées à la création et à la modification, acceptées si inchangées', async () => {
    setup({ premium: true });
    db.put('discipline_profils', { userId: USER, profilId: 'a', title: 'A', actif: true, priorite: 1, deadline: '2020-06-30' });
    db.put('discipline_tasks', { userId: USER, taskId: 't', content: 'x', statut: 'en_cours', deadline: '2020-01-01' });
    expect((await call('PATCH', '/profils/a', { deadline: '2021-01-01' })).body.code).toBe('deadline_passee');
    expect((await call('PATCH', '/profils/a', { title: 'A modifié', deadline: '2020-06-30' })).status).toBe(200);
    expect((await call('PATCH', '/profils/a', { deadline: '2099-12-31' })).status).toBe(200);
    expect((await call('PATCH', '/tasks/t', { deadline: '2021-01-01' })).body.code).toBe('deadline_passee');
    expect((await call('PATCH', '/tasks/t', { content: 'y', deadline: '2020-01-01' })).status).toBe(200);
    expect((await call('PATCH', '/tasks/t', { deadline: null })).status).toBe(200);

    const { id } = await fullInterview('nouvelle');
    expect((await call('POST', `/clarifications/${id}/valider`, { synthese: { ...SYNTHESE, deadline: '2020-01-01' }, corrigee: true })).body.code).toBe('deadline_passee');
  });
});
