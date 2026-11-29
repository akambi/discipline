'use strict';

// 1.3.0 — Rituel de fin de journée (docs/spec-rituel-fin-de-journee.md).

// Garde-fou : identifiants AWS factices. Un appel qui échapperait au mock
// échoue en authentification au lieu d'atteindre les vraies tables.
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const fs = require('fs');
const path = require('path');
const { mockClient } = require('aws-sdk-client-mock');

const PREMIUM = {
  userId: 'u-p', actif: true, complimentary: true, timezone: 'UTC',
  expoPushToken: 'ExponentPushToken[ios]',
  pushTokens: {
    'ExponentPushToken[ios]':     { platform: 'ios',     updatedAt: '2026-11-20T10:00:00.000Z' },
    'ExponentPushToken[android]': { platform: 'android', updatedAt: '2026-11-21T10:00:00.000Z' },
  },
};
const LEGACY = { userId: 'u-l', actif: true, complimentary: true, timezone: 'UTC', expoPushToken: 'ExponentPushToken[legacy]' };
const FREE   = { userId: 'u-f', actif: true, timezone: 'UTC', expoPushToken: 'ExponentPushToken[f]' };

function nowHHMM() {
  const d = new Date();
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
const withHour = (user, key) => ({ ...user, [key]: nowHHMM() });
const utcDate  = (offset = 0) => new Date(Date.now() + offset * 86400e3).toISOString().slice(0, 10);

let logSpy;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { logSpy.mockRestore(); jest.resetModules(); delete process.env.RITUEL_ENABLED; });

function jsonLogs() {
  return logSpy.mock.calls.map(c => { try { return JSON.parse(c[0]); } catch { return null; } }).filter(Boolean);
}

// ─── push-tokens.js ───────────────────────────────────────────────────────────

const PUSH_DIRS = ['push-morning', 'push-reminder', 'push-evening', 'push-confirmation'];

describe('push-tokens', () => {
  test('les 4 copies sont identiques', () => {
    const files = PUSH_DIRS.map(d => fs.readFileSync(path.join(__dirname, '../lambdas', d, 'push-tokens.js'), 'utf8'));
    for (const f of files) expect(f).toBe(files[0]);
  });

  test('tokensOf : pushTokens + expoPushToken historique, sans doublon', () => {
    const { tokensOf } = require('../lambdas/push-morning/push-tokens');
    expect(tokensOf(PREMIUM).map(t => t.platform).sort()).toEqual(['android', 'ios']);
    expect(tokensOf(LEGACY)).toEqual([{ token: 'ExponentPushToken[legacy]', platform: 'unknown' }]);
    expect(tokensOf({})).toEqual([]);
  });

  test('handleTickets retire un jeton DeviceNotRegistered', async () => {
    const { messagesFor, handleTickets } = require('../lambdas/push-morning/push-tokens');
    const ddb = { send: jest.fn().mockResolvedValue({}) };

    const msgs = messagesFor(PREMIUM, { title: 't', body: 'b' });
    const androidIdx = msgs.findIndex(m => m.to === 'ExponentPushToken[android]');
    const results = msgs.map((_, i) => i === androidIdx
      ? { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok', id: 'id' });

    const summary = await handleTickets(ddb, 'discipline_users', 'test', msgs, results);
    expect(summary).toMatchObject({ sent: 2, ok: 1, byPlatform: { ios: 1, android: 1 } });
    const updates = ddb.send.mock.calls.map(c => c[0].input);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ UpdateExpression: 'REMOVE pushTokens.#t', ExpressionAttributeNames: { '#t': 'ExponentPushToken[android]' } });
    expect(msgs[0]).not.toHaveProperty('_userId'); // charge Expo intacte
  });
});

// ─── push-confirmation : rituel ───────────────────────────────────────────────

describe('push-confirmation', () => {
  function setup(users, signaux = []) {
    const lib = require('../lambdas/push-confirmation/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    const envoyerSMS = jest.fn().mockResolvedValue({});
    jest.doMock('../lambdas/push-confirmation/expo-push', () => ({ sendExpoPush }));
    jest.doMock('../lambdas/push-confirmation/sms-sender-handler', () => ({ envoyerSMS }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: users.map(u => withHour(u, 'heureNotifConfirmation')) });
    ddbMock.on(lib.GetCommand).resolves({ Item: { signaux } });
    ddbMock.on(lib.PutCommand).resolves({});
    ddbMock.on(lib.UpdateCommand).resolves({});
    const { handler } = require('../lambdas/push-confirmation/index');
    return { handler, sendExpoPush, envoyerSMS, ddbMock, lib };
  }

  test('RITUEL_ENABLED : push sur chaque appareil, même sans priorité du jour', async () => {
    process.env.RITUEL_ENABLED = 'true';
    // Jour de revue ≠ aujourd'hui : sinon le texte est celui de la revue (le dimanche par défaut).
    const pasRevue = { ...PREMIUM, jourRevue: (new Date().getUTCDay() + 1) % 7 };
    const { handler, sendExpoPush, ddbMock, lib } = setup([pasRevue, FREE], []);
    await handler({});
    const sent = sendExpoPush.mock.calls.flatMap(c => c[0]);
    expect(sent.map(m => m.to).sort()).toEqual(['ExponentPushToken[android]', 'ExponentPushToken[ios]']);
    expect(sent[0]).toMatchObject({
      title: 'Ton rituel de fin de journée',
      body:  '2 minutes pour faire le bilan et vider ta tête.',
      data:  { screen: 'rituel', source: 'notification' },
    });
    expect(ddbMock.commandCalls(lib.PutCommand)).toHaveLength(0); // plus de jeton /confirm
    const ev = jsonLogs().find(l => l.event === 'ritual_notification_sent');
    expect(ev).toMatchObject({ type: 'analytics', userId: 'u-p', channel: 'push' });
    expect(ev.platforms.sort()).toEqual(['android', 'ios']);
  });

  test('RITUEL_ENABLED : SMS avec le lien universel /rituel', async () => {
    process.env.RITUEL_ENABLED = 'true';
    const { handler, envoyerSMS, sendExpoPush } = setup([{ ...PREMIUM, phoneNumber: '+15145551111' }]);
    await handler({});
    expect(envoyerSMS).toHaveBeenCalledTimes(1);
    expect(envoyerSMS.mock.calls[0][1]).toContain('https://pilotage.akambi.com/rituel?src=sms');
    expect(sendExpoPush).not.toHaveBeenCalled();
  });

  test('sans RITUEL_ENABLED : ancienne confirmation (apps < 1.3)', async () => {
    const { handler, sendExpoPush } = setup([LEGACY], [{ taskId: 't' }]);
    await handler({});
    const sent = sendExpoPush.mock.calls.flatMap(c => c[0]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: LEGACY.expoPushToken, title: 'As-tu fait tes 3 priorités ?', data: { screen: 'confirmation' } });
  });

  test('sans RITUEL_ENABLED : rien sans priorité du jour (comportement inchangé)', async () => {
    const { handler, sendExpoPush } = setup([LEGACY], []);
    await handler({});
    expect(sendExpoPush).not.toHaveBeenCalled();
  });
});

// ─── push-evening : réutilisation des priorités du rituel ─────────────────────

describe('push-evening', () => {
  function setup(user, tomorrowItem) {
    const lib = require('../lambdas/push-evening/node_modules/@aws-sdk/lib-dynamodb');
    const lambdaLib = require('../lambdas/push-evening/node_modules/@aws-sdk/client-lambda');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const lambdaMock = mockClient(lambdaLib.LambdaClient);
    const sendExpoPush = jest.fn().mockResolvedValue([]);
    jest.doMock('../lambdas/push-evening/expo-push', () => ({ sendExpoPush }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: [withHour(user, 'heureNotifSoir')] });
    ddbMock.on(lib.GetCommand).resolves({ Item: tomorrowItem });
    ddbMock.on(lib.UpdateCommand).resolves({});
    lambdaMock.on(lambdaLib.InvokeCommand).resolves({
      Payload: Buffer.from(JSON.stringify({ signaux: [{ taskId: 'n', content: 'Nouvelle', signal: 'critique' }] })),
    });
    const { handler } = require('../lambdas/push-evening/index');
    return { handler, sendExpoPush, lambdaMock, lambdaLib, ddbMock, lib };
  }
  const RITUEL_ITEM = { source: 'rituel', createdAt: '2026-11-21T23:10:00.000Z', signaux: [{ taskId: 'r', content: 'Du rituel', signal: 'critique' }] };

  test('réutilise les priorités du rituel si aucune tâche n\'a changé', async () => {
    const { handler, sendExpoPush, lambdaMock, lambdaLib, ddbMock, lib } =
      setup({ ...PREMIUM, tasksUpdatedAt: '2026-11-21T23:05:00.000Z' }, RITUEL_ITEM);
    await handler({});
    expect(lambdaMock.commandCalls(lambdaLib.InvokeCommand)).toHaveLength(0);
    expect(ddbMock.commandCalls(lib.GetCommand)[0].args[0].input.Key).toEqual({ userId: 'u-p', date: utcDate(1) });
    const sent = sendExpoPush.mock.calls.flatMap(c => c[0]);
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toContain('Du rituel');
  });

  test('recalcule si une tâche a changé après le rituel', async () => {
    const { handler, sendExpoPush, lambdaMock, lambdaLib } =
      setup({ ...PREMIUM, tasksUpdatedAt: '2026-11-21T23:30:00.000Z' }, RITUEL_ITEM);
    await handler({});
    expect(lambdaMock.commandCalls(lambdaLib.InvokeCommand)).toHaveLength(1);
    expect(sendExpoPush.mock.calls.flatMap(c => c[0])[0].body).toContain('Nouvelle');
  });

  test('recalcule si les priorités de demain ne viennent pas du rituel', async () => {
    const { handler, lambdaMock, lambdaLib } = setup(PREMIUM, { ...RITUEL_ITEM, source: 'soir' });
    await handler({});
    expect(lambdaMock.commandCalls(lambdaLib.InvokeCommand)).toHaveLength(1);
  });
});

// ─── pilotage-soir ────────────────────────────────────────────────────────────

describe('pilotage-soir', () => {
  function setup(tasks) {
    const lib = require('../lambdas/pilotage-soir/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const signaux = [{ taskId: 't1', content: 'A', signal: 'critique' }];
    jest.doMock('../lambdas/pilotage-soir/computeSignaux', () => ({ computeSignaux: jest.fn().mockResolvedValue(signaux) }));
    jest.doMock('../lambdas/pilotage-soir/generateSuggestions', () => ({ generateSuggestions: jest.fn().mockResolvedValue([]) }));
    ddbMock.on(lib.ScanCommand).resolves({ Items: [PREMIUM] });
    ddbMock.on(lib.QueryCommand, { TableName: 'discipline_tasks' }).resolves({ Items: tasks });
    ddbMock.on(lib.QueryCommand, { TableName: 'discipline_profils' }).resolves({ Items: [{ profilId: 'p', priorite: 1, actif: true }] });
    ddbMock.on(lib.QueryCommand, { TableName: 'discipline_task_suggestions' }).resolves({ Items: [{ profilId: 'p', statut: 'pending' }] });
    ddbMock.on(lib.PutCommand).resolves({});
    return { ddbMock, lib, handler: require('../lambdas/pilotage-soir/index').handler };
  }

  test('écrit source et signauxInitiaux', async () => {
    const { handler, ddbMock, lib } = setup([{ taskId: 't1', profilLie: 'p', statut: 'en_cours' }]);
    const r = await handler({ userId: 'u-p', dayOffset: 1, source: 'rituel' });
    expect(r.date).toBe(utcDate(1));
    const item = ddbMock.commandCalls(lib.PutCommand).map(c => c.args[0].input).find(i => i.TableName === 'discipline_signaux_soir').Item;
    expect(item).toMatchObject({ source: 'rituel', date: utcDate(1) });
    expect(item.signauxInitiaux).toEqual(item.signaux);
  });

  test('aucune tâche : renvoie la date et une liste vide, sans écrire', async () => {
    const { handler, ddbMock, lib } = setup([]);
    const r = await handler({ userId: 'u-p', dayOffset: 1, source: 'rituel' });
    expect(r).toMatchObject({ date: utcDate(1), signaux: [], empty: true });
    expect(ddbMock.commandCalls(lib.PutCommand).filter(c => c.args[0].input.TableName === 'discipline_signaux_soir')).toHaveLength(0);
  });
});

// ─── capture : idempotence ────────────────────────────────────────────────────

describe('capture', () => {
  const CLIENT_ID = '3f1c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b';

  function setup(existingTask) {
    const jwt = require('../lambdas/capture/node_modules/jsonwebtoken');
    const lib = require('../lambdas/capture/node_modules/@aws-sdk/lib-dynamodb');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const extractTask = jest.fn().mockResolvedValue({ category: 'admin', profilLie: 'p' });
    jest.doMock('../lambdas/capture/extractTask', () => ({ extractTask }));
    process.env.DISCIPLINE_JWT_SECRET = 's';
    ddbMock.on(lib.GetCommand, { TableName: 'discipline_users' }).resolves({ Item: PREMIUM });
    ddbMock.on(lib.GetCommand, { TableName: 'discipline_tasks' }).resolves({ Item: existingTask });
    ddbMock.on(lib.QueryCommand).resolves({ Items: [] });
    ddbMock.on(lib.PutCommand).resolves({});
    ddbMock.on(lib.UpdateCommand).resolves({});
    const { handler } = require('../lambdas/capture/index');
    const call = body => handler({ headers: { authorization: `Bearer ${jwt.sign({ userId: 'u-p' }, 's')}` }, body: JSON.stringify(body) });
    return { call, extractTask, ddbMock, lib };
  }

  test('clientTaskId devient le taskId, et tasksUpdatedAt est mis à jour', async () => {
    const { call, ddbMock, lib } = setup(undefined);
    const r = await call({ content: 'Appeler le notaire', clientTaskId: CLIENT_ID, source: 'rituel' });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).taskId).toBe(CLIENT_ID);
    const put = ddbMock.commandCalls(lib.PutCommand)[0].args[0].input;
    expect(put.Item).toMatchObject({ taskId: CLIENT_ID, source: 'rituel' });
    expect(put.ConditionExpression).toBe('attribute_not_exists(taskId)');
    expect(ddbMock.commandCalls(lib.UpdateCommand)[0].args[0].input.UpdateExpression).toContain('tasksUpdatedAt');
  });

  test('renvoi d\'une tâche déjà enregistrée : pas de second appel IA ni doublon', async () => {
    const { call, extractTask, ddbMock, lib } = setup({ userId: 'u-p', taskId: CLIENT_ID, category: 'admin', profilLie: 'p' });
    const r = await call({ content: 'Appeler le notaire', clientTaskId: CLIENT_ID });
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ taskId: CLIENT_ID, category: 'admin' });
    expect(extractTask).not.toHaveBeenCalled();
    expect(ddbMock.commandCalls(lib.PutCommand)).toHaveLength(0);
  });

  test('clientTaskId invalide : 400', async () => {
    const { call } = setup(undefined);
    expect((await call({ content: 'x', clientTaskId: 'pas-un-uuid' })).statusCode).toBe(400);
  });
});

// ─── API ──────────────────────────────────────────────────────────────────────

describe('api', () => {
  function setup({ user = PREMIUM, signauxItem, tasks = [], invoke } = {}) {
    const jwt = require('../lambdas/api/node_modules/jsonwebtoken');
    const lib = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
    const lambdaLib = require('../lambdas/api/node_modules/@aws-sdk/client-lambda');
    const ddbMock = mockClient(lib.DynamoDBDocumentClient);
    const lambdaMock = mockClient(lambdaLib.LambdaClient);
    process.env.DISCIPLINE_JWT_SECRET = 's';
    ddbMock.on(lib.GetCommand, { TableName: 'discipline_users' }).resolves({ Item: user });
    ddbMock.on(lib.GetCommand, { TableName: 'discipline_signaux_soir' }).resolves({ Item: signauxItem });
    ddbMock.on(lib.QueryCommand).resolves({ Items: tasks });
    ddbMock.on(lib.UpdateCommand).resolves({});
    ddbMock.on(lib.DeleteCommand).resolves({});
    lambdaMock.on(lambdaLib.InvokeCommand).resolves({ Payload: Buffer.from(JSON.stringify(invoke || {})) });
    const { handler } = require('../lambdas/api/index');
    const token = jwt.sign({ userId: user.userId }, 's');
    const call = (method, p, body) => handler({
      requestContext: { http: { method } }, rawPath: p,
      headers: { authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
    return { call, ddbMock, lib, lambdaMock, lambdaLib };
  }

  const today = () => new Date().toISOString();

  test('GET /rituel/bilan : priorités terminées réaffichées grâce à signauxInitiaux', async () => {
    const { call } = setup({
      signauxItem: {
        signaux:         [{ taskId: 't2', signal: 'important' }],
        signauxInitiaux: [{ taskId: 't1', signal: 'critique' }, { taskId: 't2', signal: 'important' }, { taskId: 'gone', signal: 'opportunite' }],
      },
      tasks: [
        { taskId: 't1', content: 'Facture', statut: 'complete', dateCompletion: today(), createdAt: '2026-01-01T00:00:00Z' },
        { taskId: 't2', content: 'Banque',  statut: 'en_cours', createdAt: '2026-01-01T00:00:00Z' },
        { taskId: 't3', content: 'Créée aujourd\'hui', statut: 'en_cours', createdAt: today() },
        { taskId: 't4', content: 'Vieille', statut: 'en_cours', createdAt: '2026-01-01T00:00:00Z' },
        { taskId: 't5', content: 'Terminée aujourd\'hui', statut: 'complete', dateCompletion: today(), createdAt: '2026-01-01T00:00:00Z' },
      ],
    });
    const r = await call('GET', '/rituel/bilan');
    expect(r.status).toBe(200);
    expect(r.body.hasSignaux).toBe(true);
    expect(r.body.priorites.map(p => [p.taskId, p.statut, p.signal])).toEqual([['t1', 'complete', 'critique'], ['t2', 'en_cours', 'important']]);
    expect(r.body.autres.map(t => t.taskId).sort()).toEqual(['t3', 't5']);
  });

  test('GET /rituel/bilan : journée vide', async () => {
    const { call } = setup({ signauxItem: undefined, tasks: [] });
    const r = await call('GET', '/rituel/bilan');
    expect(r.body).toMatchObject({ hasSignaux: false, priorites: [], autres: [] });
  });

  test('POST /rituel/demain invoque pilotage-soir avec source rituel', async () => {
    const { call, lambdaMock, lambdaLib } = setup({ invoke: { date: utcDate(1), signaux: [{ taskId: 'x' }] } });
    const r = await call('POST', '/rituel/demain');
    expect(r.status).toBe(200);
    expect(r.body.signaux).toHaveLength(1);
    const payload = JSON.parse(Buffer.from(lambdaMock.commandCalls(lambdaLib.InvokeCommand)[0].args[0].input.Payload).toString());
    expect(payload).toMatchObject({ userId: 'u-p', source: 'rituel' });
    expect([0, 1]).toContain(payload.dayOffset);
  });

  test('routes du rituel : 402 pour un non-premium, sans appel IA', async () => {
    const { call, lambdaMock, lambdaLib } = setup({ user: FREE });
    expect((await call('GET', '/rituel/bilan')).status).toBe(402);
    expect((await call('POST', '/rituel/demain')).status).toBe(402);
    expect(lambdaMock.commandCalls(lambdaLib.InvokeCommand)).toHaveLength(0);
  });

  test('DELETE /tasks/:id retire la tâche des priorités et met à jour tasksUpdatedAt', async () => {
    const { call, ddbMock, lib } = setup({ signauxItem: { signaux: [{ taskId: 't9' }, { taskId: 'autre' }] } });
    const r = await call('DELETE', '/tasks/t9');
    expect(r.status).toBe(200);
    expect(ddbMock.commandCalls(lib.DeleteCommand)[0].args[0].input.Key).toEqual({ userId: 'u-p', taskId: 't9' });
    const updates = ddbMock.commandCalls(lib.UpdateCommand).map(c => c.args[0].input);
    expect(updates.filter(u => u.TableName === 'discipline_signaux_soir').map(u => u.ExpressionAttributeValues[':signaux'])).toEqual([[{ taskId: 'autre' }], [{ taskId: 'autre' }]]);
    expect(updates.some(u => u.UpdateExpression.includes('tasksUpdatedAt'))).toBe(true);
  });

  test('DELETE /tasks/:id inconnue : 404', async () => {
    const { call, ddbMock, lib } = setup();
    const err = new Error('x'); err.name = 'ConditionalCheckFailedException';
    ddbMock.on(lib.DeleteCommand).rejects(err);
    expect((await call('DELETE', '/tasks/nope')).status).toBe(404);
  });

  test('POST /push/register ajoute un appareil sans écraser le précédent', async () => {
    const { call, ddbMock, lib } = setup({ user: LEGACY });
    const r = await call('POST', '/push/register', { expoPushToken: 'ExponentPushToken[android]', platform: 'android', timezone: 'UTC' });
    expect(r.status).toBe(200);
    const input = ddbMock.commandCalls(lib.UpdateCommand)[0].args[0].input;
    expect(Object.keys(input.ExpressionAttributeValues[':tokens']).sort()).toEqual(['ExponentPushToken[android]', 'ExponentPushToken[legacy]']);
    expect(input.ExpressionAttributeValues[':tokens']['ExponentPushToken[android]'].platform).toBe('android');
    expect(input.ExpressionAttributeValues[':pt']).toBe('ExponentPushToken[android]');
  });

  test('POST /push/unregister avec jeton : ne retire que cet appareil', async () => {
    const { call, ddbMock, lib } = setup({ user: PREMIUM });
    await call('POST', '/push/unregister', { expoPushToken: 'ExponentPushToken[ios]' });
    const input = ddbMock.commandCalls(lib.UpdateCommand)[0].args[0].input;
    expect(Object.keys(input.ExpressionAttributeValues[':tokens'])).toEqual(['ExponentPushToken[android]']);
    expect(input.ExpressionAttributeValues[':pt']).toBe('ExponentPushToken[android]');
  });

  test('POST /events : événements du rituel validés', async () => {
    const { call } = setup();
    expect((await call('POST', '/events', { event: 'ritual_opened', props: { source: 'sms' } })).status).toBe(200);
    expect((await call('POST', '/events', { event: 'ritual_opened', props: { source: 'ailleurs' } })).status).toBe(400);
    expect((await call('POST', '/events', { event: 'ritual_step_completed', props: { step: 2 } })).status).toBe(200);
    expect((await call('POST', '/events', { event: 'ritual_skipped', props: { step: 7 } })).status).toBe(400);
    expect((await call('POST', '/events', { event: 'ritual_completed', props: { tasks_captured_count: 3, tasks_completed_count: 2, duree_s: 95 } })).status).toBe(200);
    const ev = jsonLogs().find(l => l.event === 'ritual_completed');
    expect(ev).toMatchObject({ type: 'analytics', tasks_captured_count: 3, tasks_completed_count: 2, duree_s: 95 });
  });
});
