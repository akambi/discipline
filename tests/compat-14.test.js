'use strict';

// Contrat avec l'app 1.4 (types de mobile/lib/api.ts au commit 5bff773) pour
// les routes qu'elle utilise encore : users/me, tâches, priorités, capture.
// Des champs peuvent être ajoutés ; aucun champ attendu par la 1.4 ne doit
// disparaître ni changer de nom.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;
process.env.DISCIPLINE_JWT_SECRET = 'test-secret';

const { mockClient } = require('aws-sdk-client-mock');
const { createFakeDynamo } = require('./helpers/fakeDynamo');

const USER = 'u-14';
const FIELDS_14 = {
  UserProfile: ['userId', 'email', 'prenom', 'timezone', 'heureNotifMatin', 'heureNotifSoir', 'heureNotifConfirmation',
    'heureRappelSignal', 'phoneNumber', 'notifMatinActive', 'notifMidiActive', 'notifSoirActive', 'notifConfirmationActive', 'premium'],
  ServerPremium: ['actif', 'source', 'complimentary', 'status', 'productId', 'expiresAt', 'isTrial'],
  Task: ['userId', 'taskId', 'content', 'category', 'profilLie', 'nonNegociableLie', 'statut', 'createdAt', 'dateCompletion', 'deadline'],
  CaptureResult: ['success', 'taskId', 'category', 'profilLie', 'nonNegociableLie'],
  Signal: ['taskId', 'content', 'signal', 'raison', 'profilLie', 'nonNegociableLie', 'question'],
  BilanTask: ['taskId', 'content', 'statut', 'category', 'profilLie'],
};

let db, api, capture, token;
const SIGNAL = { taskId: 't1', content: 'Appeler la banque', signal: 'critique', raison: 'r', profilLie: 'p', nonNegociableLie: null, question: 'As-tu appelé la banque ?' };

function hasAll(obj, fields) {
  expect(Object.keys(obj)).toEqual(expect.arrayContaining(fields));
}

function call(handler, method, path, body) {
  return handler({
    rawPath: path, path, httpMethod: method, requestContext: { http: { method } },
    headers: { authorization: `Bearer ${token}`, Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}') }));
}

beforeAll(() => {
  jest.resetModules();
  db = createFakeDynamo();
  for (const dir of ['api', 'capture']) {
    const lib = require(`../lambdas/${dir}/node_modules/@aws-sdk/lib-dynamodb`);
    db.install(mockClient(lib.DynamoDBDocumentClient), lib);
  }
  token = require('../lambdas/api/node_modules/jsonwebtoken').sign({ userId: USER }, 'test-secret');
  jest.doMock('../lambdas/capture/extractTask', () => ({
    extractTask: async () => ({ category: 'admin', deadline: null, profilLie: 'p', nonNegociableLie: null }),
  }));
  api = require('../lambdas/api/index').handler;
  capture = require('../lambdas/capture/index').handler;

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montreal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  db.put('discipline_users', { userId: USER, email: 'a@example.com', prenom: 'a', timezone: 'America/Montreal', complimentary: true, actif: true });
  db.put('discipline_profils', { userId: USER, profilId: 'p', title: 'X', actif: true, priorite: 1 });
  db.put('discipline_signaux_soir', { userId: USER, date: today, signaux: [SIGNAL], signauxInitiaux: [SIGNAL], createdAt: new Date().toISOString() });
});

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); });

test('GET et PATCH /users/me : tous les champs de UserProfile et ServerPremium', async () => {
  const me = await call(api, 'GET', '/users/me');
  hasAll(me.body, FIELDS_14.UserProfile);
  hasAll(me.body.premium, FIELDS_14.ServerPremium);
  const patched = await call(api, 'PATCH', '/users/me', { heureNotifMatin: '07:30', notifMidiActive: false });
  expect(patched.status).toBe(200);
  hasAll(patched.body, FIELDS_14.UserProfile);
  expect(patched.body).toMatchObject({ heureNotifMatin: '07:30', notifMidiActive: false });
});

test('POST /tasks/capture : CaptureResult, tâche enregistrée avec tous les champs de Task', async () => {
  const r = await call(capture, 'POST', '/tasks/capture', { content: 'Appeler le courtier' });
  expect(r.status).toBe(200);
  hasAll(r.body, FIELDS_14.CaptureResult);
  hasAll(db.get('discipline_tasks', { userId: USER, taskId: r.body.taskId }), FIELDS_14.Task);
});

test('GET /tasks, PATCH { statut }, DELETE : formes de la 1.4', async () => {
  const list = await call(api, 'GET', '/tasks');
  expect(list.status).toBe(200);
  hasAll(list.body, ['tasks', 'cursor']);
  const task = list.body.tasks[0];
  hasAll(task, FIELDS_14.Task);

  const done = await call(api, 'PATCH', `/tasks/${task.taskId}`, { statut: 'complete' });
  expect(done.body).toEqual({ success: true, taskId: task.taskId, statut: 'complete', dateCompletion: expect.any(String) });
  const back = await call(api, 'PATCH', `/tasks/${task.taskId}`, { statut: 'en_cours' });
  expect(back.body).toEqual({ success: true, taskId: task.taskId, statut: 'en_cours', dateCompletion: null });

  const del = await call(api, 'DELETE', `/tasks/${task.taskId}`);
  expect(del.body).toEqual({ success: true, taskId: task.taskId });
});

test('priorités du jour, de demain et bilan du rituel : champs de la 1.4', async () => {
  const today = await call(api, 'GET', '/priorities/today');
  hasAll(today.body, ['date', 'signaux', 'recalculeManuel']);
  hasAll(today.body.signaux[0], FIELDS_14.Signal);

  const tomorrow = await call(api, 'GET', '/priorities/tomorrow');
  hasAll(tomorrow.body, ['date', 'signaux', 'empty']);

  const bilan = await call(api, 'GET', '/rituel/bilan');
  hasAll(bilan.body, ['date', 'hasSignaux', 'priorites', 'autres']);
  for (const t of [...bilan.body.priorites, ...bilan.body.autres]) hasAll(t, FIELDS_14.BilanTask);
});
