'use strict';

// Lot 1 — DELETE /users/me, POST /push/unregister, garde sur /push/register (lambdas/api).

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const {
  DynamoDBDocumentClient, GetCommand, QueryCommand, ScanCommand, BatchWriteCommand, DeleteCommand, UpdateCommand,
} = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
const jwt = require('../lambdas/api/node_modules/jsonwebtoken');

const ddbMock = mockClient(DynamoDBDocumentClient);
const USER_ID = 'u-1';

let handler;
let token;
let logSpy;

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
  handler = require('../lambdas/api/index').handler;
  token = jwt.sign({ userId: USER_ID, email: 'a@example.com' }, 'test-secret');
});

function call(method, path) {
  return handler({
    rawPath: path,
    requestContext: { http: { method } },
    headers: { authorization: `Bearer ${token}` },
    body: method === 'POST' ? JSON.stringify({ expoPushToken: 'ExponentPushToken[x]' }) : undefined,
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}') }));
}

const TABLE_SORT_KEYS = {
  discipline_tasks: 'taskId',
  discipline_profils: 'profilId',
  discipline_signaux_soir: 'date',
  discipline_task_suggestions: 'suggestionId',
};

function itemsFor(table, n) {
  return Array.from({ length: n }, (_, i) => ({ userId: USER_ID, [TABLE_SORT_KEYS[table]]: `${table}-${i}` }));
}

beforeEach(() => {
  ddbMock.reset();
  delete process.env.REVENUECAT_SECRET_API_KEY;
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  ddbMock.on(GetCommand).resolves({ Item: { userId: USER_ID, email: 'a@example.com' } });
  ddbMock.on(QueryCommand).callsFake(input => ({ Items: itemsFor(input.TableName, input.TableName === 'discipline_tasks' ? 60 : 2) }));
  ddbMock.on(ScanCommand).callsFake(input => ({
    Items: input.TableName === 'discipline_confirm_tokens' ? [{ token: 'c1' }] : [{ token: 'm1' }, { token: 'm2' }],
  }));
  ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });
  ddbMock.on(DeleteCommand).resolves({});
  ddbMock.on(UpdateCommand).resolves({});
});

afterEach(() => logSpy.mockRestore());

describe('DELETE /users/me', () => {
  test('supprime toutes les données, la ligne utilisateur en dernier', async () => {
    const r = await call('DELETE', '/users/me');
    expect(r.status).toBe(200);
    expect(r.body.deleted).toEqual({
      tasks: 60, profils: 2, signaux: 2, suggestions: 2, clarifications: 2,
      confirmTokens: 1, magicTokens: 2, revenuecat: 'skipped', user: 1,
    });

    // 60 tâches → 3 lots (25 + 25 + 10)
    const taskBatches = ddbMock.commandCalls(BatchWriteCommand)
      .filter(c => c.args[0].input.RequestItems.discipline_tasks);
    expect(taskBatches.map(c => c.args[0].input.RequestItems.discipline_tasks.length)).toEqual([25, 25, 10]);

    // Scans filtrés sur l'utilisateur / son email
    const scans = ddbMock.commandCalls(ScanCommand).map(c => c.args[0].input);
    expect(scans.find(s => s.TableName === 'discipline_confirm_tokens').ExpressionAttributeValues).toEqual({ ':v': USER_ID });
    expect(scans.find(s => s.TableName === 'discipline_magic_tokens').ExpressionAttributeValues).toEqual({ ':v': 'a@example.com' });

    // La ligne utilisateur est supprimée après tous les BatchWrite
    const cmds = ddbMock.calls().map(c => c.args[0]);
    let lastBatch = -1;
    cmds.forEach((c, i) => { if (c instanceof BatchWriteCommand) lastBatch = i; });
    const userDelete = cmds.findIndex(c => c instanceof DeleteCommand && c.input.TableName === 'discipline_users');
    expect(userDelete).toBeGreaterThan(lastBatch);

    const log = logSpy.mock.calls.map(c => JSON.parse(c[0])).find(l => l.type === 'account_deleted');
    expect(log.userId).toBe(USER_ID);
    expect(JSON.stringify(log)).not.toContain('a@example.com');
  });

  test('UnprocessedItems relancés', async () => {
    let first = true;
    ddbMock.on(BatchWriteCommand).callsFake(input => {
      const table = Object.keys(input.RequestItems)[0];
      if (first && table === 'discipline_profils') {
        first = false;
        return { UnprocessedItems: { [table]: input.RequestItems[table].slice(0, 1) } };
      }
      return { UnprocessedItems: {} };
    });
    const r = await call('DELETE', '/users/me');
    expect(r.status).toBe(200);
    const profilBatches = ddbMock.commandCalls(BatchWriteCommand)
      .filter(c => c.args[0].input.RequestItems.discipline_profils);
    expect(profilBatches.map(c => c.args[0].input.RequestItems.discipline_profils.length)).toEqual([2, 1]);
  });

  test('échec DynamoDB : erreur, la ligne utilisateur n\'est PAS supprimée', async () => {
    ddbMock.on(BatchWriteCommand).rejects(new Error('boom'));
    await expect(call('DELETE', '/users/me')).rejects.toThrow('boom');
    const userDelete = ddbMock.commandCalls(DeleteCommand).filter(c => c.args[0].input.TableName === 'discipline_users');
    expect(userDelete).toHaveLength(0);
  });

  test('second appel (compte déjà supprimé) : 200, compteurs à 0', async () => {
    ddbMock.on(GetCommand).resolves({});
    ddbMock.on(QueryCommand).resolves({ Items: [] });
    ddbMock.on(ScanCommand).resolves({ Items: [] });
    const r = await call('DELETE', '/users/me');
    expect(r.status).toBe(200);
    expect(r.body.deleted).toMatchObject({ tasks: 0, profils: 0, magicTokens: 0, user: 0 });
    expect(ddbMock.commandCalls(BatchWriteCommand)).toHaveLength(0);
  });

  test('RevenueCat : appel DELETE si clé configurée, échec non bloquant', async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_test';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const r = await call('DELETE', '/users/me');
    expect(r.status).toBe(200);
    expect(r.body.deleted.revenuecat).toBe('failed');
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://api.revenuecat.com/v1/subscribers/${USER_ID}`,
      expect.objectContaining({ method: 'DELETE' }),
    );
    fetchSpy.mockRestore();
    console.error.mockRestore();
  });

  test('sans JWT : 401', async () => {
    const r = await handler({ rawPath: '/users/me', requestContext: { http: { method: 'DELETE' } }, headers: {} });
    expect(r.statusCode).toBe(401);
  });
});

describe('push', () => {
  test('/push/unregister retire le token', async () => {
    const r = await call('POST', '/push/unregister');
    expect(r.status).toBe(200);
    expect(ddbMock.commandCalls(UpdateCommand)[0].args[0].input.UpdateExpression).toMatch(/REMOVE expoPushToken$/);
  });

  test('/push/unregister sur compte supprimé : 200', async () => {
    const err = Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });
    ddbMock.on(UpdateCommand).rejects(err);
    const r = await call('POST', '/push/unregister');
    expect(r.status).toBe(200);
  });

  test('/push/register sur compte supprimé : 404, aucune ligne recréée', async () => {
    const err = Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });
    ddbMock.on(UpdateCommand).rejects(err);
    const r = await call('POST', '/push/register');
    expect(r.status).toBe(404);
    expect(ddbMock.commandCalls(UpdateCommand)[0].args[0].input.ConditionExpression).toBe('attribute_exists(#uid)');
  });

  test('/push/register normal : 200', async () => {
    const r = await call('POST', '/push/register');
    expect(r.status).toBe(200);
  });
});
