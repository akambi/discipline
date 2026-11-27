'use strict';

// v1.4.0 — fin des accès offerts à durée limitée (lambdas/push-morning).

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { noticeFor, expiredToLog, noticeMessage } = require('../lambdas/push-morning/complimentaryNotices');

// 25/11/2026 13:00 UTC = 08:00 à Montréal.
const NOW = Date.parse('2026-11-25T13:00:00Z');
const END = d => `2026-${d}T04:59:59.000Z`; // 23:59:59 à Montréal la veille (UTC+1 jour)

const base = { userId: 'u1', timezone: 'America/Montreal' };

describe('noticeFor', () => {
  test.each([
    ['J-3', { complimentaryUntil: END('11-29') }, { kind: 'j3', daysLeft: 3 }],
    ['jour J', { complimentaryUntil: END('11-26') }, { kind: 'j0', daysLeft: 0 }],
    ['J-2 : rien', { complimentaryUntil: END('11-28') }, null],
    ['J-3 déjà envoyé', { complimentaryUntil: END('11-29'), complimentaryNoticeJ3: END('11-29') }, null],
    ['J-3 envoyé pour une ancienne date (prolongation)', { complimentaryUntil: END('11-29'), complimentaryNoticeJ3: END('11-20') }, { kind: 'j3', daysLeft: 3 }],
    ['abonné store', { complimentaryUntil: END('11-26'), abonnement: { status: 'active', expiresAt: '2027-01-01T00:00:00Z' } }, null],
    ['accès permanent', { complimentary: true, complimentaryUntil: END('11-26') }, null],
    ['déjà expiré', { complimentaryUntil: '2026-11-24T04:59:59.000Z' }, null],
  ])('%s', (_, fields, expected) => {
    expect(noticeFor({ ...base, ...fields }, NOW)).toEqual(expected);
  });
});

describe('expiredToLog', () => {
  test('une seule fois par date de fin', () => {
    const u = { ...base, complimentaryUntil: '2026-11-24T04:59:59.000Z' };
    expect(expiredToLog(u, NOW)).toBe(true);
    expect(expiredToLog({ ...u, complimentaryExpiredLogged: u.complimentaryUntil }, NOW)).toBe(false);
    expect(expiredToLog({ ...base, complimentaryUntil: END('12-01') }, NOW)).toBe(false);
  });
});

describe('noticeMessage', () => {
  test('jamais abonné : essai mentionné, ouvre le paywall', () => {
    const m = noticeMessage({ ...base, complimentaryUntil: END('11-29') }, { kind: 'j3' }, {});
    expect(m.body).toBe('Ton accès offert se termine le 28/11. Continue avec RedSignal Premium : 7 jours d\'essai gratuit.');
    expect(m.data).toEqual({ screen: 'paywall', source: 'expiration' });
    expect(m.body.length).toBeLessThanOrEqual(178);
  });

  test('ancien abonné : pas de mention de l\'essai', () => {
    const m = noticeMessage({ ...base, complimentaryUntil: END('11-26'), abonnement: { status: 'expired' } }, { kind: 'j0' }, {});
    expect(m.body).toBe('Ton accès offert se termine aujourd\'hui. Continue avec RedSignal Premium.');
  });

  test('TRIAL_DAYS_LABEL vide : pas de durée', () => {
    const m = noticeMessage({ ...base, complimentaryUntil: END('11-26') }, { kind: 'j0' }, { TRIAL_DAYS_LABEL: '' });
    expect(m.body).not.toMatch(/essai/);
  });
});

describe('handler push-morning', () => {
  let logSpy;
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'] });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { logSpy.mockRestore(); jest.useRealTimers(); jest.resetModules(); });

  function analytics() {
    return logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } })
      .filter(l => l && l.type === 'analytics');
  }

  test('J-3 envoyé, expiré journalisé (sans jeton), marqueurs conditionnels', async () => {
    const lib = require('../lambdas/push-morning/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    jest.doMock('../lambdas/push-morning/expo-push', () => ({ sendExpoPush }));
    const j3 = { ...base, actif: true, expoPushToken: 'ExponentPushToken[a]', heureNotifMatin: '08:00',
      complimentaryUntil: END('11-29'), acquisition: { code: 'ENERGIE-NOV26' } };
    const expired = { userId: 'u2', actif: true, expoPushToken: null, timezone: 'America/Montreal',
      complimentaryUntil: '2026-11-24T04:59:59.000Z', acquisition: { code: 'ENERGIE-NOV26' } };
    const offWindow = { ...j3, userId: 'u3', expoPushToken: 'ExponentPushToken[c]', heureNotifMatin: '11:00' };
    ddbMock.on(lib.ScanCommand).resolves({ Items: [j3, expired, offWindow] });
    ddbMock.on(lib.GetCommand).resolves({});
    ddbMock.on(lib.UpdateCommand).resolves({});

    const { handler } = require('../lambdas/push-morning/index');
    await handler({});

    const scan = ddbMock.commandCalls(lib.ScanCommand)[0].args[0].input;
    expect(scan.FilterExpression).toContain('attribute_exists(complimentaryUntil)');

    const sent = sendExpoPush.mock.calls.flatMap(c => c[0]);
    expect(sent.map(m => m.to)).toEqual(['ExponentPushToken[a]']);
    expect(sent[0].data).toEqual({ screen: 'paywall', source: 'expiration' });

    const upd = ddbMock.commandCalls(lib.UpdateCommand).map(c => c.args[0].input);
    expect(upd.find(u => u.Key.userId === 'u1').ExpressionAttributeNames).toEqual({ '#m': 'complimentaryNoticeJ3' });
    expect(upd.find(u => u.Key.userId === 'u2').UpdateExpression).toBe('SET complimentaryExpiredLogged = :u');
    expect(upd.find(u => u.Key.userId === 'u3')).toBeUndefined();

    const ev = analytics();
    expect(ev).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: 'complimentary_expiring_notified', userId: 'u1', code: 'ENERGIE-NOV26', days_left: 3 }),
      expect.objectContaining({ event: 'complimentary_expired', userId: 'u2', code: 'ENERGIE-NOV26', subscribed: false }),
    ]));
  });

  test('marqueur déjà posé par une autre exécution : pas de doublon', async () => {
    const lib = require('../lambdas/push-morning/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    jest.doMock('../lambdas/push-morning/expo-push', () => ({ sendExpoPush }));
    const j0 = { ...base, actif: true, expoPushToken: 'ExponentPushToken[a]', heureNotifMatin: '08:00', complimentaryUntil: END('11-26') };
    ddbMock.on(lib.ScanCommand).resolves({ Items: [j0] });
    ddbMock.on(lib.GetCommand).resolves({});
    ddbMock.on(lib.UpdateCommand).rejects(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' }));

    const { handler } = require('../lambdas/push-morning/index');
    await handler({});
    expect(sendExpoPush).not.toHaveBeenCalled();
  });
});
