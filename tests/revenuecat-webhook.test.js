'use strict';

// Lot 3 — webhook RevenueCat (lambdas/revenuecat-webhook).

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, UpdateCommand, GetCommand } = require('../node_modules/@aws-sdk/lib-dynamodb');

const ddbMock = mockClient(DynamoDBDocumentClient);
const AUTH = 'Bearer whsec-test';

let handler;
let logSpy;

beforeAll(() => {
  handler = require('../lambdas/revenuecat-webhook/index').handler;
});

beforeEach(() => {
  ddbMock.reset();
  process.env.REVENUECAT_WEBHOOK_AUTH = AUTH;
  ddbMock.on(UpdateCommand).resolves({});
  ddbMock.on(GetCommand).resolves({ Item: { userId: 'u-1' } });
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => logSpy.mockRestore());

function logs(type) {
  return logSpy.mock.calls.map(c => JSON.parse(c[0])).filter(l => l.type === type);
}

function rcEvent(overrides = {}) {
  return {
    id: 'evt-1',
    type: 'INITIAL_PURCHASE',
    app_user_id: 'u-1',
    original_app_user_id: 'u-1',
    aliases: ['u-1'],
    product_id: 'redsignal_premium_annual',
    period_type: 'TRIAL',
    entitlement_ids: ['premium'],
    expiration_at_ms: Date.parse('2026-11-13T12:00:00Z'),
    event_timestamp_ms: 1000,
    environment: 'SANDBOX',
    store: 'APP_STORE',
    price: 0,
    currency: 'USD',
    price_in_purchased_currency: 0,
    ...overrides,
  };
}

function call(ev, auth = AUTH) {
  return handler({ headers: auth ? { authorization: auth } : {}, body: JSON.stringify({ api_version: '1.0', event: ev }) })
    .then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
}

function lastUpdate() {
  const c = ddbMock.commandCalls(UpdateCommand);
  return c[c.length - 1].args[0].input;
}

describe('authentification', () => {
  test('sans en-tête : 401, rien écrit', async () => {
    const r = await call(rcEvent(), null);
    expect(r.status).toBe(401);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test('mauvais en-tête : 401', async () => {
    expect((await call(rcEvent(), 'Bearer nope')).status).toBe(401);
  });

  test('variable non configurée : 401 (jamais ouvert par défaut)', async () => {
    delete process.env.REVENUECAT_WEBHOOK_AUTH;
    expect((await call(rcEvent(), '')).status).toBe(401);
  });
});

describe('correspondance des événements', () => {
  test.each([
    ['INITIAL_PURCHASE essai', { type: 'INITIAL_PURCHASE', period_type: 'TRIAL' }, 'trial', true, 'trial_started'],
    ['INITIAL_PURCHASE payant', { type: 'INITIAL_PURCHASE', period_type: 'NORMAL' }, 'active', false, 'purchase_completed'],
    ['RENEWAL (conversion essai)', { type: 'RENEWAL', period_type: 'NORMAL', is_trial_conversion: true }, 'active', false, 'purchase_completed'],
    ['CANCELLATION', { type: 'CANCELLATION', period_type: 'TRIAL', cancel_reason: 'UNSUBSCRIBE' }, 'cancelled', true, 'subscription_cancelled'],
    ['UNCANCELLATION', { type: 'UNCANCELLATION', period_type: 'NORMAL' }, 'active', false, null],
    ['BILLING_ISSUE', { type: 'BILLING_ISSUE', period_type: 'NORMAL' }, 'billing_issue', false, null],
    ['EXPIRATION', { type: 'EXPIRATION', period_type: 'NORMAL' }, 'expired', false, 'expired'],
  ])('%s', async (_, overrides, status, isTrial, analytics) => {
    const r = await call(rcEvent(overrides));
    expect(r.status).toBe(200);
    const upd = lastUpdate();
    expect(upd.Key).toEqual({ userId: 'u-1' });
    expect(upd.ExpressionAttributeValues[':a']).toMatchObject({
      status, isTrial,
      productId: 'redsignal_premium_annual',
      expiresAt: '2026-11-13T12:00:00.000Z',
      environment: 'SANDBOX',
      lastEventId: 'evt-1',
      lastEventAt: 1000,
    });
    const a = logs('analytics');
    if (analytics) {
      expect(a).toHaveLength(1);
      expect(a[0]).toMatchObject({ event: analytics, userId: 'u-1', platform: 'ios', productId: 'redsignal_premium_annual' });
    } else {
      expect(a).toHaveLength(0);
    }
  });

  test('RENEWAL : from_trial journalisé', async () => {
    await call(rcEvent({ type: 'RENEWAL', is_trial_conversion: true, period_type: 'NORMAL' }));
    expect(logs('analytics')[0]).toMatchObject({ renewal: true, from_trial: true });
  });

  test.each(['TEST', 'PRODUCT_CHANGE', 'SUBSCRIPTION_PAUSED'])('%s : journalisé, aucun changement', async type => {
    const r = await call(rcEvent({ type }));
    expect(r.status).toBe(200);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test('autre entitlement : ignoré', async () => {
    await call(rcEvent({ entitlement_ids: ['autre'] }));
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });
});

describe('identité, ordre et doublons', () => {
  test('id anonyme : on prend l\'alias interne', async () => {
    await call(rcEvent({ app_user_id: '$RCAnonymousID:abc', original_app_user_id: '$RCAnonymousID:abc', aliases: ['$RCAnonymousID:abc', 'u-9'] }));
    expect(lastUpdate().Key).toEqual({ userId: 'u-9' });
  });

  test('uniquement anonyme : ignoré, 200', async () => {
    const r = await call(rcEvent({ app_user_id: '$RCAnonymousID:abc', original_app_user_id: '$RCAnonymousID:abc', aliases: [] }));
    expect(r.status).toBe(200);
    expect(r.body.ignored).toBe('anonymous_user');
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test('condition atomique : utilisateur existant + événement plus récent', async () => {
    await call(rcEvent());
    const upd = lastUpdate();
    expect(upd.ConditionExpression).toContain('attribute_exists(userId)');
    expect(upd.ConditionExpression).toContain('abonnement.lastEventAt < :ts');
  });

  test('événement plus ancien / rejoué : 200 stale, pas d\'événement analytique', async () => {
    ddbMock.on(UpdateCommand).rejects(Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' }));
    const r = await call(rcEvent());
    expect(r.status).toBe(200);
    expect(r.body.result).toBe('stale');
    expect(logs('analytics')).toHaveLength(0);
  });

  test('utilisateur inconnu (compte supprimé) : 200 unknown_user', async () => {
    ddbMock.on(UpdateCommand).rejects(Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' }));
    ddbMock.on(GetCommand).resolves({});
    const r = await call(rcEvent());
    expect(r.status).toBe(200);
    expect(r.body.result).toBe('unknown_user');
  });

  test('erreur DynamoDB inattendue : exception (500, RevenueCat réessaie)', async () => {
    ddbMock.on(UpdateCommand).rejects(new Error('throttled'));
    await expect(call(rcEvent())).rejects.toThrow('throttled');
  });

  test('TRANSFER : les anciens comptes passent en expiré', async () => {
    const r = await call(rcEvent({ type: 'TRANSFER', transferred_from: ['u-old', '$RCAnonymousID:x'], transferred_to: ['u-new'] }));
    expect(r.status).toBe(200);
    const upds = ddbMock.commandCalls(UpdateCommand).map(c => c.args[0].input);
    expect(upds).toHaveLength(1);
    expect(upds[0].Key).toEqual({ userId: 'u-old' });
    expect(upds[0].ExpressionAttributeValues[':a'].status).toBe('expired');
  });

  test('corps base64 (Function URL)', async () => {
    const body = Buffer.from(JSON.stringify({ event: rcEvent() })).toString('base64');
    const r = await handler({ headers: { authorization: AUTH }, isBase64Encoded: true, body });
    expect(r.statusCode).toBe(200);
  });
});

describe('attribution aux codes partenaires', () => {
  test('trial_started porte acquisitionCode', async () => {
    ddbMock.on(UpdateCommand).resolves({ Attributes: { userId: 'u-1', acquisition: { code: 'ENERGIE-NOV26' } } });
    await call(rcEvent());
    expect(logs('analytics')[0]).toMatchObject({ event: 'trial_started', acquisitionCode: 'ENERGIE-NOV26' });
    expect(ddbMock.commandCalls(UpdateCommand)[0].args[0].input.ReturnValues).toBe('ALL_NEW');
  });

  test('sans acquisition : acquisitionCode null', async () => {
    await call(rcEvent());
    expect(logs('analytics')[0].acquisitionCode).toBeNull();
  });
});
