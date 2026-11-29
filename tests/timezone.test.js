'use strict';

// 1.5.1 — fuseau horaire : module partagé, script d'admin, /push/register.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, UpdateCommand, QueryCommand } = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
const { DynamoDBClient } = require('../lambdas/api/node_modules/@aws-sdk/client-dynamodb');
const jwt = require('../lambdas/api/node_modules/jsonwebtoken');

const tzmod = require('../lambdas/api/timezone');
const script = require('../scripts/set-timezone');

const ddbMock = mockClient(DynamoDBDocumentClient);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
let logSpy;

beforeEach(() => {
  ddbMock.reset();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { logSpy.mockRestore(); });

const updates = () => ddbMock.commandCalls(UpdateCommand).map(c => c.args[0].input);

describe('module timezone', () => {
  test('valide et normalise les fuseaux IANA', () => {
    expect(tzmod.canonicalTimezone('europe/paris')).toBe('Europe/Paris');
    expect(tzmod.isValidTimezone('Mars/Olympus')).toBe(false);
    expect(tzmod.isValidTimezone('UTC')).toBe(false); // jamais envoyé par un appareil réel
    expect(tzmod.isValidTimezone(undefined)).toBe(false);
  });

  test('fuseau de l\'appareil : appliqué sauf choix manuel', () => {
    expect(tzmod.shouldApplyDeviceTimezone({ timezone: 'America/Montreal' }, 'Europe/Paris')).toBe(true);
    expect(tzmod.shouldApplyDeviceTimezone({ timezone: 'Europe/Paris' }, 'Europe/Paris')).toBe(true); // source absente → auto
    expect(tzmod.shouldApplyDeviceTimezone({ timezone: 'Europe/Paris', timezoneSource: 'auto' }, 'Europe/Paris')).toBe(false);
    expect(tzmod.shouldApplyDeviceTimezone({ timezone: 'Africa/Dakar', timezoneSource: 'manual' }, 'Europe/Paris')).toBe(false);
  });

  test('applyTimezone n\'écrit que timezone et timezoneSource', async () => {
    ddbMock.on(UpdateCommand).resolves({ Attributes: { timezone: 'America/Montreal' } });
    const res = await tzmod.applyTimezone(ddb, 'T', 'u1', 'Europe/Paris', 'auto');
    expect(res).toMatchObject({ changed: true, previous: 'America/Montreal', timezone: 'Europe/Paris' });
    const [u] = updates();
    expect(u.UpdateExpression).toBe('SET #tz = :tz, timezoneSource = :src');
    expect(u.ExpressionAttributeValues).toMatchObject({ ':tz': 'Europe/Paris', ':src': 'auto' });
  });

  test('applyTimezone automatique : ne remplace pas un choix manuel', async () => {
    const err = Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });
    ddbMock.on(UpdateCommand).rejects(err);
    const res = await tzmod.applyTimezone(ddb, 'T', 'u1', 'Europe/Paris', 'auto', { onlyIfNotManual: true });
    expect(res.changed).toBe(false);
    expect(updates()[0].ConditionExpression).toMatch(/timezoneSource <> :manual/);
  });
});

describe('scripts/set-timezone.js', () => {
  test('arguments : fuseau invalide, email manquant, --apply', () => {
    expect(() => script.parseArgs(['Mars/Olympus', 'a@x.com'])).toThrow(/invalide/);
    expect(() => script.parseArgs(['Europe/Paris'])).toThrow(/email/);
    expect(() => script.parseArgs(['Europe/Paris', 'a@x.com', '--force'])).toThrow(/inconnue/);
    expect(script.parseArgs(['europe/paris', 'A@X.com', 'a@x.com', '--apply']))
      .toEqual({ timezone: 'Europe/Paris', emails: ['a@x.com'], apply: true });
  });

  test('simulation : n\'écrit rien', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'a@x.com', timezone: 'America/Montreal' }] });
    const sum = await script.run({ timezone: 'Europe/Paris', emails: ['a@x.com'], apply: false }, ddb);
    expect(sum).toMatchObject({ wouldUpdate: 1, updated: 0 });
    expect(updates()).toHaveLength(0);
  });

  test('--apply : met à jour les seuls utilisateurs trouvés', async () => {
    ddbMock.on(QueryCommand, { ExpressionAttributeValues: { ':e': 'a@x.com' } })
      .resolves({ Items: [{ userId: 'u1', email: 'a@x.com', timezone: 'America/Montreal' }] });
    ddbMock.on(QueryCommand, { ExpressionAttributeValues: { ':e': 'b@x.com' } }).resolves({ Items: [] });
    ddbMock.on(QueryCommand, { ExpressionAttributeValues: { ':e': 'c@x.com' } })
      .resolves({ Items: [{ userId: 'u3', email: 'c@x.com', timezone: 'Europe/Paris', timezoneSource: 'auto' }] });
    ddbMock.on(UpdateCommand).resolves({ Attributes: { timezone: 'America/Montreal' } });
    const sum = await script.run({ timezone: 'Europe/Paris', emails: ['a@x.com', 'b@x.com', 'c@x.com'], apply: true }, ddb);
    expect(sum).toMatchObject({ updated: 1, notFound: 1, unchanged: 1 });
    expect(updates().map(u => u.Key.userId)).toEqual(['u1']);
  });
});

describe('POST /push/register', () => {
  let handler, token;
  beforeAll(() => {
    process.env.DISCIPLINE_JWT_SECRET = 's';
    handler = require('../lambdas/api/index').handler;
    token = jwt.sign({ userId: 'u-1' }, 's');
  });

  test('ignore le fuseau renvoyé par les apps ≤ 1.5.0', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Europe/Paris', timezoneSource: 'auto' } });
    ddbMock.on(UpdateCommand).resolves({});
    const r = await handler({
      rawPath: '/push/register', requestContext: { http: { method: 'POST' } },
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ expoPushToken: 'ExponentPushToken[x]', timezone: 'America/Montreal', platform: 'android' }),
    });
    expect(r.statusCode).toBe(200);
    const u = updates()[0];
    expect(JSON.stringify(u)).not.toMatch(/America\/Montreal/);
    expect(u.ExpressionAttributeNames['#tz']).toBeUndefined();
  });
});

describe('PUT /users/me/timezone', () => {
  let handler, token;
  beforeAll(() => {
    process.env.DISCIPLINE_JWT_SECRET = 's';
    handler = require('../lambdas/api/index').handler;
    token = jwt.sign({ userId: 'u-1' }, 's');
  });
  const put = body => handler({
    rawPath: '/users/me/timezone', requestContext: { http: { method: 'PUT' } },
    headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));

  test('auto : remplace le fuseau par défaut', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'America/Montreal' } });
    ddbMock.on(UpdateCommand).resolves({ Attributes: { timezone: 'America/Montreal' } });
    const r = await put({ timezone: 'Europe/Paris', source: 'auto' });
    expect(r).toEqual({ status: 200, body: { timezone: 'Europe/Paris', timezoneSource: 'auto', changed: true } });
    expect(updates()[0].ConditionExpression).toMatch(/timezoneSource <> :manual/);
  });

  test('auto : jamais appliqué sur un choix manuel', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Africa/Dakar', timezoneSource: 'manual' } });
    const r = await put({ timezone: 'Europe/Paris', source: 'auto' });
    expect(r.body).toEqual({ timezone: 'Africa/Dakar', timezoneSource: 'manual', changed: false });
    expect(updates()).toHaveLength(0);
  });

  test('auto + reset : revient à la détection automatique', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Africa/Dakar', timezoneSource: 'manual' } });
    ddbMock.on(UpdateCommand).resolves({ Attributes: { timezone: 'Africa/Dakar' } });
    const r = await put({ timezone: 'Europe/Paris', source: 'auto', reset: true });
    expect(r.body).toMatchObject({ timezone: 'Europe/Paris', timezoneSource: 'auto' });
    expect(updates()[0].ConditionExpression).toBe('attribute_exists(userId)');
  });

  test('manual : toujours appliqué', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Europe/Paris', timezoneSource: 'auto' } });
    ddbMock.on(UpdateCommand).resolves({ Attributes: { timezone: 'Europe/Paris' } });
    const r = await put({ timezone: 'Africa/Casablanca', source: 'manual' });
    expect(r.body).toMatchObject({ timezone: 'Africa/Casablanca', timezoneSource: 'manual', changed: true });
    expect(updates()[0].ExpressionAttributeValues[':src']).toBe('manual');
  });

  test('auto déjà à jour : aucune écriture', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Europe/Paris', timezoneSource: 'auto' } });
    const r = await put({ timezone: 'Europe/Paris', source: 'auto' });
    expect(r.body.changed).toBe(false);
    expect(updates()).toHaveLength(0);
  });

  test('entrées invalides : 400', async () => {
    expect((await put({ timezone: 'Mars/Olympus', source: 'auto' })).status).toBe(400);
    expect((await put({ timezone: 'Europe/Paris', source: 'gps' })).status).toBe(400);
  });

  test('GET /users/me expose timezoneSource (absent = auto)', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', timezone: 'Europe/Paris', lastSeenAt: '2999-01-01' } });
    const r = await handler({ rawPath: '/users/me', requestContext: { http: { method: 'GET' } }, headers: { authorization: `Bearer ${token}` } });
    expect(JSON.parse(r.body).timezoneSource).toBe('auto');
  });
});
