'use strict';

// 1.5.1 — fuseau à la création du compte (lambdas/auth).

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } =
  require('../lambdas/auth/node_modules/@aws-sdk/lib-dynamodb');

const ddbMock = mockClient(DynamoDBDocumentClient);
let handler, logSpy;

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
  handler = require('../lambdas/auth/index').handler;
});

beforeEach(() => {
  ddbMock.reset();
  ddbMock.on(GetCommand, { Key: { token: 'tok' } })
    .resolves({ Item: { token: 'tok', email: 'nouveau@example.com', ttl: Math.floor(Date.now() / 1000) + 600 } });
  ddbMock.on(QueryCommand).resolves({ Items: [] });
  ddbMock.on(PutCommand).resolves({});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => logSpy.mockRestore());

const verify = body => handler({ rawPath: '/auth/verify', requestContext: { http: { method: 'POST' } }, body: JSON.stringify(body) })
  .then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
const createdUser = () => ddbMock.commandCalls(PutCommand).map(c => c.args[0].input).find(i => i.Item?.userId)?.Item;
const logs = type => logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } }).filter(l => l?.type === type);

test('création avec le fuseau envoyé par l\'app', async () => {
  const r = await verify({ token: 'tok', timezone: 'Europe/Paris' });
  expect(r.status).toBe(200);
  expect(r.body.timezone).toBe('Europe/Paris');
  expect(createdUser()).toMatchObject({ timezone: 'Europe/Paris', timezoneSource: 'auto' });
  expect(logs('timezone_fallback')).toHaveLength(0);
});

test('création sans fuseau : America/Toronto, journalisé', async () => {
  const r = await verify({ token: 'tok' });
  expect(r.body.timezone).toBe('America/Toronto');
  expect(createdUser()).toMatchObject({ timezone: 'America/Toronto', timezoneSource: 'auto' });
  expect(logs('timezone_fallback')).toEqual([expect.objectContaining({ origin: 'auth', received: null })]);
});

test('fuseau invalide : America/Toronto, jamais America/Montreal', async () => {
  const r = await verify({ token: 'tok', timezone: 'Pas/Un_Fuseau' });
  expect(r.body.timezone).toBe('America/Toronto');
  expect(JSON.stringify(createdUser())).not.toMatch(/Montreal/);
});

test('compte existant : fuseau inchangé à la connexion', async () => {
  ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'nouveau@example.com', prenom: 'n', timezone: 'Africa/Dakar', timezoneSource: 'manual' }] });
  const r = await verify({ token: 'tok', timezone: 'Europe/Paris' });
  expect(r.body.timezone).toBe('Africa/Dakar');
  expect(createdUser()).toBeUndefined();
});
