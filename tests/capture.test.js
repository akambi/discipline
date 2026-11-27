'use strict';

// POST /tasks/capture (lambdas/capture) — réécrit pour la 1.5.0 : la version
// précédente du fichier était corrompue dans le dépôt depuis 8b6d8e7.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;
process.env.DISCIPLINE_JWT_SECRET = 'test-secret';

const jwt = require('../lambdas/capture/node_modules/jsonwebtoken');
const { mockClient } = require('aws-sdk-client-mock');

const LIB = '../lambdas/capture/node_modules/@aws-sdk/lib-dynamodb';
const TOKEN = jwt.sign({ userId: 'aka' }, 'test-secret');
const UUID = '0b6c3a8e-5f0d-4e2a-9c1b-2d3e4f5a6b7c';

const PREMIUM_USER = { userId: 'aka', complimentary: true };
const FREE_USER    = { userId: 'aka' };
const PROFILS = [
  { userId: 'aka', profilId: 'achat_maison', nom: 'Acheter maison', priorite: 1, actif: true, nonNegociables: [] },
  { userId: 'aka', profilId: 'ca_reussir_etranger', nom: 'Réussir à l\'étranger', priorite: 2, actif: true, nonNegociables: [] },
];

let ddbMock, lib, mockExtractTask, handler;

function event(body, { token = TOKEN } = {}) {
  return {
    httpMethod: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  };
}

function setup({ user = PREMIUM_USER, profils = PROFILS, existingTask = null } = {}) {
  jest.resetModules();
  lib = require(LIB);
  ddbMock = mockClient(lib.DynamoDBDocumentClient);
  ddbMock.on(lib.GetCommand, { TableName: 'discipline_users' }).resolves({ Item: user });
  ddbMock.on(lib.GetCommand, { TableName: 'discipline_tasks' }).resolves({ Item: existingTask || undefined });
  ddbMock.on(lib.QueryCommand).resolves({ Items: profils });
  ddbMock.on(lib.PutCommand).resolves({});
  ddbMock.on(lib.UpdateCommand).resolves({});
  mockExtractTask = jest.fn().mockResolvedValue({
    category: 'revenu', deadline: '2026-12-15', profilLie: 'achat_maison', nonNegociableLie: null,
  });
  jest.doMock('../lambdas/capture/extractTask', () => ({ extractTask: mockExtractTask }));
  handler = require('../lambdas/capture/index').handler;
}

afterEach(() => { jest.resetModules(); });

test('401 sans jeton', async () => {
  setup();
  const res = await handler(event({ content: 'x' }, { token: null }));
  expect(res.statusCode).toBe(401);
});

test('400 sans content', async () => {
  setup();
  const res = await handler(event({}));
  expect(res.statusCode).toBe(400);
});

test('402 pour un non-premium, sans appel IA', async () => {
  setup({ user: FREE_USER });
  const res = await handler(event({ content: 'Appeler le courtier' }));
  expect(res.statusCode).toBe(402);
  expect(mockExtractTask).not.toHaveBeenCalled();
});

test('200 : tâche classée par l\'IA puis enregistrée', async () => {
  setup();
  const res = await handler(event({ content: 'Appeler le courtier', source: 'rituel' }));
  expect(res.statusCode).toBe(200);
  expect(JSON.parse(res.body)).toMatchObject({ success: true, category: 'revenu', profilLie: 'achat_maison' });

  // Contexte local (date du jour, pays) transmis depuis la 1.5.0.
  expect(mockExtractTask).toHaveBeenCalledWith('Appeler le courtier', PROFILS, expect.objectContaining({ date_du_jour: expect.any(String), pays: 'Canada (Québec)' }));
  const put = ddbMock.commandCalls(lib.PutCommand)[0].args[0].input;
  expect(put.TableName).toBe('discipline_tasks');
  expect(put.Item).toMatchObject({
    userId: 'aka', content: 'Appeler le courtier', category: 'revenu', deadline: '2026-12-15',
    profilLie: 'achat_maison', statut: 'en_cours', dateCompletion: null, source: 'rituel',
  });
  // tasksUpdatedAt mis à jour pour push-evening.
  expect(ddbMock.commandCalls(lib.UpdateCommand)).toHaveLength(1);
});

test('valeurs par défaut quand l\'IA ne renvoie rien d\'utile', async () => {
  setup();
  mockExtractTask.mockResolvedValue({});
  const res = await handler(event({ content: 'Acheter du lait' }));
  expect(JSON.parse(res.body)).toMatchObject({ category: 'personnel', profilLie: null });
});

test('400 si plus de 2 réalisations actives', async () => {
  setup({ profils: [...PROFILS, { ...PROFILS[0], profilId: 'troisieme', priorite: 3 }] });
  const res = await handler(event({ content: 'x' }));
  expect(res.statusCode).toBe(400);
  expect(mockExtractTask).not.toHaveBeenCalled();
});

test('clientTaskId déjà enregistré : tâche existante renvoyée, sans IA ni doublon', async () => {
  setup({ existingTask: { taskId: UUID, category: 'admin', profilLie: null, nonNegociableLie: null } });
  const res = await handler(event({ content: 'x', clientTaskId: UUID }));
  expect(JSON.parse(res.body)).toMatchObject({ taskId: UUID, category: 'admin' });
  expect(mockExtractTask).not.toHaveBeenCalled();
  expect(ddbMock.commandCalls(lib.PutCommand)).toHaveLength(0);
});

test('400 si clientTaskId n\'est pas un UUID v4', async () => {
  setup();
  const res = await handler(event({ content: 'x', clientTaskId: 'abc' }));
  expect(res.statusCode).toBe(400);
});
