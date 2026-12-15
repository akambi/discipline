'use strict';

// 1.6.0 — langue du compte côté API (lambdas/api) : lecture / écriture,
// erreurs traduites selon Accept-Language, Cercle filtré, langue transmise à l'IA.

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
let db, handler, clarifyMock, logSpy;

function setup(user = {}) {
  jest.resetModules();
  const lib = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
  db = createFakeDynamo();
  db.install(mockClient(lib.DynamoDBDocumentClient), lib);
  db.put('discipline_users', {
    userId: USER, email: 'a@example.com', timezone: 'America/Montreal', actif: true, complimentary: true, ...user,
  });
  clarifyMock = {
    MAX_RELANCES: 3,
    nextTurn: jest.fn(async () => ({ tour: { type: 'question', numero: 1, question: 'Q ?', options: [], cible: 'resultat', clarity: 'vague' } })),
    evaluateClarity: jest.fn(async () => ({ clarity: 'precis', manque: [] })),
    firstActions: jest.fn(async () => ({ actions: [] })),
  };
  jest.doMock('../lambdas/api/clarify', () => clarifyMock);
  handler = require('../lambdas/api/index').handler;
}

function call(method, path, body, headers = {}) {
  return handler({
    rawPath: path, requestContext: { http: { method } },
    headers: { authorization: `Bearer ${token}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}'), headers: r.headers }));
}
const userItem = () => db.get('discipline_users', { userId: USER });

beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => logSpy.mockRestore());

describe('langue du compte', () => {
  test('compte antérieur à la 1.6.0 : GET /users/me renvoie fr, rien n\'est écrit', async () => {
    setup();
    const r = await call('GET', '/users/me');
    expect(r.status).toBe(200);
    expect(r.body.language).toBe('fr');
    expect(userItem().language).toBeUndefined();
  });

  test('PATCH /users/me : langue enregistrée', async () => {
    setup();
    const r = await call('PATCH', '/users/me', { language: 'en' });
    expect(r.status).toBe(200);
    expect(userItem().language).toBe('en');
    expect((await call('GET', '/users/me')).body.language).toBe('en');
  });

  test('PATCH /users/me : langue non prise en charge refusée', async () => {
    setup();
    const r = await call('PATCH', '/users/me', { language: 'de' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('invalid_language');
    expect(userItem().language).toBeUndefined();
  });
});

describe('erreurs selon Accept-Language', () => {
  test('sans en-tête (apps 1.5.x) : texte français inchangé', async () => {
    setup();
    const r = await call('GET', '/route-inexistante');
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('Route non trouvée');
  });

  test('Accept-Language: en : texte anglais', async () => {
    setup();
    const r = await call('GET', '/route-inexistante', undefined, { 'accept-language': 'en-CA' });
    expect(r.body.error).toBe('Not found.');
  });

  test('CORS : Accept-Language autorisé', async () => {
    setup();
    const r = await call('GET', '/users/me');
    expect(r.headers['Access-Control-Allow-Headers']).toMatch(/Accept-Language/);
  });
});

describe('Cercle', () => {
  const EVENTS = [
    { cercle: 'c1', eventId: 'e1', type: 'victoire', titre: 'Victoire', contenu: 'Texte FR', titreEn: 'Win', contenuEn: 'EN text', datePublication: '2027-01-12T10:00:00Z' },
    { cercle: 'c1', eventId: 'e2', type: 'recit', titre: 'Récit', contenu: 'Seulement en français', datePublication: '2027-01-13T10:00:00Z' },
  ];

  test('compte français : tous les événements, en français', async () => {
    setup({ cercle: 'c1' });
    EVENTS.forEach(e => db.put('discipline_cercle_events', e));
    const r = await call('GET', '/cercle/events');
    expect(r.body.events.map(e => e.titre).sort()).toEqual(['Récit', 'Victoire']);
  });

  test('compte anglais : seulement les événements traduits, jamais le texte français', async () => {
    setup({ cercle: 'c1', language: 'en' });
    EVENTS.forEach(e => db.put('discipline_cercle_events', e));
    const r = await call('GET', '/cercle/events');
    expect(r.body.events).toHaveLength(1);
    expect(r.body.events[0]).toMatchObject({ titre: 'Win', contenu: 'EN text' });
    expect(JSON.stringify(r.body.events)).not.toMatch(/Seulement en français/);
  });
});

describe('IA : langue transmise', () => {
  test.each([['en', 'en'], [undefined, 'fr']])('entretien de clarification : compte %s → language %s', async (language, expected) => {
    setup(language ? { language } : {});
    const r = await call('POST', '/clarifications', { mode: 'nouvelle', rawInput: 'Acheter une maison, financement' });
    expect(r.status).toBeLessThan(300);
    expect(clarifyMock.nextTurn).toHaveBeenCalledWith(expect.objectContaining({ language: expected }));
  });
});
