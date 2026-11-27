'use strict';

// Lot 3 — routes abonnement de discipline-api : 402, /subscription/sync, /events, /users/me.

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, UpdateCommand } = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand } = require('../lambdas/api/node_modules/@aws-sdk/client-lambda');
const jwt = require('../lambdas/api/node_modules/jsonwebtoken');

const ddbMock = mockClient(DynamoDBDocumentClient);
const lambdaMock = mockClient(LambdaClient);

let handler;
let token;
let logSpy;

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 's';
  handler = require('../lambdas/api/index').handler;
  token = jwt.sign({ userId: 'u-1' }, 's');
});

beforeEach(() => {
  ddbMock.reset();
  lambdaMock.reset();
  delete process.env.REVENUECAT_SECRET_API_KEY;
  ddbMock.on(UpdateCommand).resolves({});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => { logSpy.mockRestore(); jest.restoreAllMocks(); });

function call(method, path, body) {
  return handler({
    rawPath: path,
    requestContext: { http: { method } },
    headers: { authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}') }));
}

const FUTURE = new Date(Date.now() + 7 * 86400e3).toISOString();
const PAST   = new Date(Date.now() - 86400e3).toISOString();

describe('routes IA réservées au premium', () => {
  test('recalcul : 402 sans premium, pilotage-soir non invoqué', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
    const r = await call('POST', '/priorities/recalculate');
    expect(r.status).toBe(402);
    expect(r.body.code).toBe('premium_required');
    expect(lambdaMock.commandCalls(InvokeCommand)).toHaveLength(0);
  });

  test('suggestions : 402 sans premium', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', abonnement: { status: 'active', expiresAt: PAST } } });
    const r = await call('POST', '/profils/achat_maison/suggestions');
    expect(r.status).toBe(402);
  });

  test('recalcul : autorisé avec un essai en cours', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', abonnement: { status: 'trial', expiresAt: FUTURE } } });
    lambdaMock.on(InvokeCommand).resolves({ Payload: Buffer.from(JSON.stringify({ signaux: [], date: '2026-11-06' })) });
    const r = await call('POST', '/priorities/recalculate');
    expect(r.status).toBe(200);
  });
});

describe('GET /users/me', () => {
  test('expose la vue premium (complimentary)', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', email: 'a@b.c', complimentary: true } });
    const r = await call('GET', '/users/me');
    expect(r.body.premium).toMatchObject({ actif: true, source: 'complimentary', complimentary: true });
  });

  test('accès offert par un code : libellé et date de fin exposés', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', complimentaryUntil: FUTURE, complimentaryLabel: 'Club' } });
    const r = await call('GET', '/users/me');
    expect(r.body.premium).toMatchObject({ actif: true, complimentary: true, complimentaryUntil: FUTURE, complimentaryLabel: 'Club' });
  });

  test('lastSeenAt : écrit une fois par jour', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
    await call('GET', '/users/me');
    const upd = ddbMock.commandCalls(UpdateCommand).map(c => c.args[0].input);
    expect(upd).toHaveLength(1);
    expect(upd[0].UpdateExpression).toBe('SET lastSeenAt = :now');

    ddbMock.resetHistory();
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', lastSeenAt: new Date().toISOString() } });
    await call('GET', '/users/me');
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test('lastSeenAt : un échec n\'empêche pas la réponse', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
    ddbMock.on(UpdateCommand).rejects(new Error('throttled'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call('GET', '/users/me')).status).toBe(200);
  });
});

describe('POST /subscription/sync', () => {
  function rcResponse(subscriber) {
    return jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => ({ subscriber }) });
  }

  test('503 si la clé RevenueCat n\'est pas configurée', async () => {
    expect((await call('POST', '/subscription/sync')).status).toBe(503);
  });

  test('essai en cours : écrit abonnement et conserve lastEventAt', async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_x';
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', abonnement: { lastEventAt: 5, lastEventId: 'e' } } });
    const fetchSpy = rcResponse({
      entitlements: { premium: { expires_date: FUTURE, product_identifier: 'redsignal_premium_annual' } },
      subscriptions: { redsignal_premium_annual: { expires_date: FUTURE, period_type: 'trial', store: 'app_store', is_sandbox: true } },
    });
    const r = await call('POST', '/subscription/sync');
    expect(r.status).toBe(200);
    expect(fetchSpy.mock.calls[0][0]).toBe('https://api.revenuecat.com/v1/subscribers/u-1');
    expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe('Bearer sk_x');
    const a = ddbMock.commandCalls(UpdateCommand)[0].args[0].input.ExpressionAttributeValues[':a'];
    expect(a).toMatchObject({ status: 'trial', isTrial: true, productId: 'redsignal_premium_annual', expiresAt: FUTURE, store: 'APP_STORE', environment: 'SANDBOX', lastEventAt: 5, lastEventId: 'e' });
    expect(r.body.premium).toMatchObject({ actif: true, status: 'trial', isTrial: true });
  });

  test('annulé (unsubscribe détecté) : cancelled mais toujours premium', async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_x';
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
    rcResponse({
      entitlements: { premium: { expires_date: FUTURE, product_identifier: 'redsignal_premium_monthly' } },
      subscriptions: { redsignal_premium_monthly: { expires_date: FUTURE, period_type: 'normal', unsubscribe_detected_at: PAST } },
    });
    const r = await call('POST', '/subscription/sync');
    expect(r.body.premium).toMatchObject({ actif: true, status: 'cancelled' });
  });

  test("plus d'entitlement côté RevenueCat : abonnement existant passé en expiré", async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_x';
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1', abonnement: { status: 'active', expiresAt: FUTURE } } });
    rcResponse({ entitlements: {}, subscriptions: {} });
    const r = await call('POST', '/subscription/sync');
    expect(ddbMock.commandCalls(UpdateCommand)[0].args[0].input.ExpressionAttributeValues[':a'].status).toBe('expired');
    expect(r.body.premium.actif).toBe(false);
  });

  test('aucun achat, aucun abonnement : rien écrit', async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_x';
    ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
    rcResponse({ entitlements: {}, subscriptions: {} });
    const r = await call('POST', '/subscription/sync');
    expect(r.status).toBe(200);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test('RevenueCat en erreur : 502', async () => {
    process.env.REVENUECAT_SECRET_API_KEY = 'sk_x';
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call('POST', '/subscription/sync')).status).toBe(502);
  });
});

describe('POST /events', () => {
  test('paywall_viewed journalisé en JSON structuré', async () => {
    const r = await call('POST', '/events', { event: 'paywall_viewed', props: { source: 'onboarding', platform: 'ios', email: 'x@y.z' } });
    expect(r.status).toBe(200);
    const log = logSpy.mock.calls.map(c => JSON.parse(c[0])).find(l => l.type === 'analytics');
    expect(log).toMatchObject({ event: 'paywall_viewed', userId: 'u-1', source: 'onboarding', platform: 'ios', origin: 'app' });
    expect(log).not.toHaveProperty('email');
  });

  test('restore avec found', async () => {
    await call('POST', '/events', { event: 'restore', props: { found: true } });
    expect(logSpy.mock.calls.map(c => JSON.parse(c[0])).find(l => l.type === 'analytics').found).toBe(true);
  });

  test('événement inconnu (ex. purchase_completed côté client) : 400', async () => {
    expect((await call('POST', '/events', { event: 'purchase_completed' })).status).toBe(400);
  });
});
