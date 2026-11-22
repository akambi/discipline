'use strict';

// Lot 1 — compte de démo pour la review Apple (lambdas/auth).

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } =
  require('../lambdas/auth/node_modules/@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand } = require('../lambdas/auth/node_modules/@aws-sdk/client-ses');

const ddbMock = mockClient(DynamoDBDocumentClient);
const sesMock = mockClient(SESClient);

const REVIEW_EMAIL = 'review@example.com';
const REVIEW_CODE  = 'abcd1234ef';

function call(path, body) {
  return handler({ rawPath: path, requestContext: { http: { method: 'POST' } }, body: JSON.stringify(body) })
    .then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
}

let handler;
let logSpy;

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
  handler = require('../lambdas/auth/index').handler;
});

beforeEach(() => {
  ddbMock.reset();
  sesMock.reset();
  process.env.REVIEW_EMAIL = REVIEW_EMAIL;
  delete process.env.REVIEW_EMAILS;
  process.env.REVIEW_CODE  = REVIEW_CODE;
  ddbMock.on(PutCommand).resolves({});
  ddbMock.on(DeleteCommand).resolves({});
  ddbMock.on(GetCommand).resolves({});
  ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u-demo', email: REVIEW_EMAIL, prenom: 'review', timezone: 'America/Montreal' }] });
  sesMock.on(SendEmailCommand).resolves({});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => logSpy.mockRestore());

function demoLogs() {
  return logSpy.mock.calls
    .map(c => { try { return JSON.parse(c[0]); } catch { return null; } })
    .filter(l => l && l.type === 'demo_login');
}

describe('POST /auth/magic-link', () => {
  test('REVIEW_EMAIL : aucun email envoyé, mode code', async () => {
    const r = await call('/auth/magic-link', { email: 'Review@Example.com ' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ success: true, mode: 'code' });
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
    expect(demoLogs()[0].result).toBe('code_requested');
  });

  test('autre adresse : flux magic link inchangé', async () => {
    const r = await call('/auth/magic-link', { email: 'someone@example.com' });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe('link');
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(1);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(1);
  });

  test('REVIEW_CODE trop court : flux de démo désactivé, email envoyé', async () => {
    process.env.REVIEW_CODE = 'short';
    const r = await call('/auth/magic-link', { email: REVIEW_EMAIL });
    expect(r.body.mode).toBe('link');
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(1);
  });
});

describe('POST /auth/code', () => {
  test('bon code : session ouverte, compteur remis à zéro, connexion journalisée', async () => {
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(200);
    expect(r.body.userId).toBe('u-demo');
    expect(typeof r.body.token).toBe('string');
    expect(r.body.isNew).toBe(false);
    expect(ddbMock.commandCalls(DeleteCommand)[0].args[0].input.Key).toEqual({ token: 'demo_lockout' });
    const log = demoLogs().find(l => l.result === 'success');
    expect(log).toMatchObject({ email: REVIEW_EMAIL, userId: 'u-demo' });
  });

  test('premier login de démo : utilisateur créé (isNew)', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(200);
    expect(r.body.isNew).toBe(true);
    const put = ddbMock.commandCalls(PutCommand).find(c => c.args[0].input.TableName === 'discipline_users');
    expect(put.args[0].input.Item).not.toHaveProperty('complimentary');
  });

  test('mauvais code : 401, échec compté et journalisé', async () => {
    ddbMock.on(UpdateCommand).resolves({ Attributes: { failures: 1 } });
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: 'wrong-code' });
    expect(r.status).toBe(401);
    const upd = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(upd.Key).toEqual({ token: 'demo_lockout' });
    expect(upd.ExpressionAttributeNames).toEqual({ '#ttl': 'ttl' });
    expect(upd.UpdateExpression).toContain('failures = :one'); // compteur absent → reset
    expect(demoLogs().find(l => l.result === 'failure').failures).toBe(1);
  });

  test('échecs dans la fenêtre : incrément (ADD)', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { token: 'demo_lockout', kind: 'demo_lockout', failures: 3, ttl: Math.floor(Date.now() / 1000) + 600 } });
    ddbMock.on(UpdateCommand).resolves({ Attributes: { failures: 4 } });
    await call('/auth/code', { email: REVIEW_EMAIL, code: 'wrong-code' });
    expect(ddbMock.commandCalls(UpdateCommand)[0].args[0].input.UpdateExpression).toContain('ADD failures :one');
  });

  test('10 échecs : 429, même avec le bon code', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { token: 'demo_lockout', kind: 'demo_lockout', failures: 10, ttl: Math.floor(Date.now() / 1000) + 600 } });
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(429);
    expect(demoLogs().find(l => l.result === 'locked')).toBeTruthy();
  });

  test('blocage expiré : on peut se reconnecter', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { token: 'demo_lockout', kind: 'demo_lockout', failures: 10, ttl: Math.floor(Date.now() / 1000) - 1 } });
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(200);
  });

  test('autre adresse que REVIEW_EMAIL : 401 même avec le bon code', async () => {
    const r = await call('/auth/code', { email: 'someone@example.com', code: REVIEW_CODE });
    expect(r.status).toBe(401);
    expect(ddbMock.commandCalls(QueryCommand)).toHaveLength(0);
  });

  test('variables absentes : 401', async () => {
    delete process.env.REVIEW_EMAIL;
    delete process.env.REVIEW_CODE;
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(401);
  });
});

describe('REVIEW_EMAILS (plusieurs adresses de démo)', () => {
  beforeEach(() => {
    delete process.env.REVIEW_EMAIL;
    process.env.REVIEW_EMAILS = ' Demo1@Example.com, demo2@example.com ,,';
  });

  test('chaque adresse de la liste passe en mode code, sans email', async () => {
    for (const email of ['demo1@example.com', 'DEMO2@example.com']) {
      const r = await call('/auth/magic-link', { email });
      expect(r.body).toEqual({ success: true, mode: 'code' });
    }
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(0);
  });

  test('bon code avec une adresse de la liste : session ouverte', async () => {
    const r = await call('/auth/code', { email: 'demo2@example.com', code: REVIEW_CODE });
    expect(r.status).toBe(200);
    expect(r.body.token).toBeTruthy();
  });

  test('adresse hors liste : 401', async () => {
    const r = await call('/auth/code', { email: 'someone@example.com', code: REVIEW_CODE });
    expect(r.status).toBe(401);
  });

  test('REVIEW_EMAIL reste accepté en plus de la liste', async () => {
    process.env.REVIEW_EMAIL = REVIEW_EMAIL;
    const r = await call('/auth/code', { email: REVIEW_EMAIL, code: REVIEW_CODE });
    expect(r.status).toBe(200);
    const r2 = await call('/auth/code', { email: 'demo1@example.com', code: REVIEW_CODE });
    expect(r2.status).toBe(200);
  });

  test('liste vide ou REVIEW_CODE trop court : démo désactivée', async () => {
    process.env.REVIEW_EMAILS = ' , ';
    expect((await call('/auth/code', { email: 'demo1@example.com', code: REVIEW_CODE })).status).toBe(401);
    process.env.REVIEW_EMAILS = 'demo1@example.com';
    process.env.REVIEW_CODE = 'short';
    expect((await call('/auth/code', { email: 'demo1@example.com', code: 'short' })).status).toBe(401);
  });
});

describe('POST /auth/verify', () => {
  test("l'item de compteur de démo n'est jamais accepté comme jeton", async () => {
    ddbMock.on(GetCommand).resolves({ Item: { token: 'demo_lockout', kind: 'demo_lockout', failures: 1, ttl: Math.floor(Date.now() / 1000) + 600 } });
    const r = await call('/auth/verify', { token: 'demo_lockout' });
    expect(r.status).toBe(401);
  });

  test('jeton valide : flux inchangé', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { token: 't1', email: 'someone@example.com', ttl: Math.floor(Date.now() / 1000) + 600 } });
    const r = await call('/auth/verify', { token: 't1' });
    expect(r.status).toBe(200);
    expect(r.body.userId).toBe('u-demo');
  });
});
