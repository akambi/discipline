'use strict';

// Lot 3 — routes et Lambdas réservées au premium.

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');

const FUTURE = new Date(Date.now() + 7 * 86400e3).toISOString();
const PREMIUM  = { userId: 'u-p', actif: true, expoPushToken: 'ExponentPushToken[p]', complimentary: true, timezone: 'UTC' };
const TRIAL    = { userId: 'u-t', actif: true, expoPushToken: 'ExponentPushToken[t]', abonnement: { status: 'trial', expiresAt: FUTURE }, timezone: 'UTC' };
const FREE     = { userId: 'u-f', actif: true, expoPushToken: 'ExponentPushToken[f]', phoneNumber: '+15145550000', timezone: 'UTC' };

function nowHHMM() {
  const d = new Date();
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function withHour(user, key) {
  return { ...user, [key]: nowHHMM() };
}

let logSpy;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { logSpy.mockRestore(); jest.resetModules(); });

function skipLog() {
  return logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } })
    .find(l => l && l.type === 'skip_non_premium');
}

// ─── Lambdas de rappels ───────────────────────────────────────────────────────

describe.each([
  ['push-morning',  'heureNotifMatin'],
  ['push-reminder', 'heureRappelSignal'],
])('%s', (dir, hourKey) => {
  test('seuls les utilisateurs premium reçoivent un push', async () => {
    const lib = require(`../lambdas/${dir}/node_modules/@aws-sdk/lib-dynamodb`);
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    jest.doMock(`../lambdas/${dir}/expo-push`, () => ({ sendExpoPush }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: [withHour(PREMIUM, hourKey), withHour(TRIAL, hourKey), withHour(FREE, hourKey)] });
    ddbMock.on(lib.GetCommand).resolves({ Item: { signaux: [{ taskId: 't', content: 'x', signal: 'critique', question: 'q' }] } });
    ddbMock.on(lib.UpdateCommand).resolves({});

    const { handler } = require(`../lambdas/${dir}/index`);
    await handler({});

    const sentTo = sendExpoPush.mock.calls.flatMap(c => c[0]).map(m => m.to);
    expect(sentTo).toEqual(expect.arrayContaining([PREMIUM.expoPushToken, TRIAL.expoPushToken]));
    expect(sentTo).not.toContain(FREE.expoPushToken);
    expect(skipLog()).toMatchObject({ count: 1 });
  });
});

describe('push-evening', () => {
  test("pilotage-soir n'est jamais invoqué pour un non-premium", async () => {
    const lib = require('../lambdas/push-evening/node_modules/@aws-sdk/lib-dynamodb');
    const lambdaLib = require('../lambdas/push-evening/node_modules/@aws-sdk/client-lambda');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const lambdaMock = mockClient(lambdaLib.LambdaClient);
    jest.doMock('../lambdas/push-evening/expo-push', () => ({ sendExpoPush: jest.fn().mockResolvedValue([]) }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: [withHour(PREMIUM, 'heureNotifSoir'), withHour(FREE, 'heureNotifSoir')] });
    ddbMock.on(lib.UpdateCommand).resolves({});
    lambdaMock.on(lambdaLib.InvokeCommand).resolves({ Payload: Buffer.from(JSON.stringify({ signaux: [] })) });

    const { handler } = require('../lambdas/push-evening/index');
    await handler({});

    const invokedFor = lambdaMock.commandCalls(lambdaLib.InvokeCommand)
      .map(c => JSON.parse(Buffer.from(c.args[0].input.Payload).toString()).userId);
    expect(invokedFor).toEqual(['u-p']);
  });
});

describe('push-confirmation', () => {
  test('ni push ni SMS pour un non-premium', async () => {
    const lib = require('../lambdas/push-confirmation/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    const envoyerSMS = jest.fn().mockResolvedValue({});
    jest.doMock('../lambdas/push-confirmation/expo-push', () => ({ sendExpoPush }));
    jest.doMock('../lambdas/push-confirmation/sms-sender-handler', () => ({ envoyerSMS }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: [withHour(FREE, 'heureNotifConfirmation'), withHour({ ...PREMIUM, phoneNumber: '+15145551111' }, 'heureNotifConfirmation')] });
    ddbMock.on(lib.GetCommand).resolves({ Item: { signaux: [{ taskId: 't' }] } });
    ddbMock.on(lib.PutCommand).resolves({});
    ddbMock.on(lib.UpdateCommand).resolves({});

    const { handler } = require('../lambdas/push-confirmation/index');
    await handler({ source: 'aws.events' });

    expect(envoyerSMS.mock.calls.map(c => c[0])).toEqual(['+15145551111']);
    expect(sendExpoPush.mock.calls.flatMap(c => c[0]).map(m => m.to)).not.toContain(FREE.expoPushToken);
  });
});

// ─── pilotage-soir ────────────────────────────────────────────────────────────

describe('pilotage-soir', () => {
  function setup(users) {
    const lib = require('../lambdas/pilotage-soir/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const computeSignaux = jest.fn().mockResolvedValue([]);
    const generateSuggestions = jest.fn().mockResolvedValue([]);
    jest.doMock('../lambdas/pilotage-soir/computeSignaux', () => ({ computeSignaux }));
    jest.doMock('../lambdas/pilotage-soir/generateSuggestions', () => ({ generateSuggestions }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: users });
    ddbMock.on(lib.QueryCommand).resolves({ Items: [{ userId: 'x', profilId: 'p', priorite: 1, actif: true, nonNegociables: [] }] });
    ddbMock.on(lib.PutCommand).resolves({});
    return { ddbMock, lib, computeSignaux, handler: require('../lambdas/pilotage-soir/index').handler };
  }

  test('invocation unitaire non-premium : aucun appel IA', async () => {
    const { handler, computeSignaux, ddbMock, lib } = setup([FREE]);
    const r = await handler({ userId: 'u-f', dayOffset: 0 });
    expect(r).toMatchObject({ skipped: 'non_premium', signaux: [] });
    expect(computeSignaux).not.toHaveBeenCalled();
    expect(ddbMock.commandCalls(lib.QueryCommand)).toHaveLength(0);
  });

  test('cron : seuls les premium sont traités', async () => {
    const { handler, ddbMock, lib } = setup([PREMIUM, FREE]);
    await handler({});
    const queried = new Set(ddbMock.commandCalls(lib.QueryCommand).map(c => c.args[0].input.ExpressionAttributeValues[':uid']));
    expect([...queried]).toEqual(['u-p']);
  });
});

// ─── capture ──────────────────────────────────────────────────────────────────

describe('capture', () => {
  test('402 pour un non-premium, sans appel IA', async () => {
    const jwt = require('../lambdas/capture/node_modules/jsonwebtoken');
    const lib = require('../lambdas/capture/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const extractTask = jest.fn();
    jest.doMock('../lambdas/capture/extractTask', () => ({ extractTask }));
    process.env.DISCIPLINE_JWT_SECRET = 's';
    ddbMock.on(lib.GetCommand).resolves({ Item: FREE });

    const { handler } = require('../lambdas/capture/index');
    const r = await handler({
      headers: { authorization: `Bearer ${jwt.sign({ userId: 'u-f' }, 's')}` },
      body: JSON.stringify({ content: 'appeler le notaire' }),
    });
    expect(r.statusCode).toBe(402);
    expect(JSON.parse(r.body).code).toBe('premium_required');
    expect(extractTask).not.toHaveBeenCalled();
  });
});
