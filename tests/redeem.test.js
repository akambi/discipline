'use strict';

// v1.4.0 — codes d'accès partenaires : POST /access-codes/redeem (lambdas/auth).

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, TransactWriteCommand } =
  require('../lambdas/auth/node_modules/@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand } = require('../lambdas/auth/node_modules/@aws-sdk/client-ses');
const { codeState } = require('../lambdas/auth/redeem');
const { accessEndFromNow, endOfLocalDay, formatDayMonth } = require('../lambdas/auth/localTime');
const { installSteps, welcomeEmail } = require('../lambdas/auth/welcomeEmail');

const ddbMock = mockClient(DynamoDBDocumentClient);
const sesMock = mockClient(SESClient);

const NOW = Date.parse('2026-11-25T15:00:00Z');
const CODE = {
  code: 'ENERGIE-NOV26', label: 'Énergie Cardio Plateau', partnerType: 'gym', durationDays: 30,
  validFrom: '2026-11-01T04:00:00.000Z', validUntil: '2027-02-01T04:59:59.000Z',
  maxRedemptions: 200, redemptionCount: 3, active: true,
};

let handler;
let logSpy;
let rlCounts;
let codeItem;

function call(body, ip = '1.2.3.4') {
  return handler({
    rawPath: '/access-codes/redeem',
    requestContext: { http: { method: 'POST', sourceIp: ip } },
    body: JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
}

const ok = (extra = {}) => ({ code: 'energie-nov26 ', email: ' Nouveau@Example.com', consent: true, ...extra });

function logs(type) {
  return logSpy.mock.calls
    .map(c => { try { return JSON.parse(c[0]); } catch { return null; } })
    .filter(l => l && l.type === type);
}

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
  handler = require('../lambdas/auth/index').handler;
});

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'] });
  ddbMock.reset();
  sesMock.reset();
  delete process.env.REVIEW_EMAIL;
  delete process.env.REVIEW_EMAILS;
  delete process.env.INSTALL_LINKS_JSON;
  rlCounts = {};
  codeItem = { ...CODE };
  // Compteurs de limite : simulés en mémoire.
  ddbMock.on(UpdateCommand, { TableName: 'discipline_magic_tokens' }).callsFake(input => {
    rlCounts[input.Key.token] = (rlCounts[input.Key.token] || 0) + 1;
    return { Attributes: { n: rlCounts[input.Key.token] } };
  });
  ddbMock.on(GetCommand, { TableName: 'discipline_magic_tokens' }).callsFake(input =>
    (rlCounts[input.Key.token] ? { Item: { n: rlCounts[input.Key.token] } } : {}));
  ddbMock.on(GetCommand, { TableName: 'discipline_access_codes' }).callsFake(input =>
    (codeItem && input.Key.code === codeItem.code ? { Item: codeItem } : {}));
  ddbMock.on(QueryCommand).resolves({ Items: [] });
  ddbMock.on(TransactWriteCommand).resolves({});
  sesMock.on(SendEmailCommand).resolves({});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore();
  jest.useRealTimers();
});

function transact() {
  const calls = ddbMock.commandCalls(TransactWriteCommand);
  return calls.length ? calls[0].args[0].input.TransactItems : null;
}

describe('activation réussie', () => {
  test('nouvel utilisateur : compte créé, compteur incrémenté, email envoyé, journalisé', async () => {
    const r = await call(ok());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, label: 'Énergie Cardio Plateau', emailSent: true });
    // 25/11 10:00 à Montréal + 30 jours → 25/12, 23:59:59 locale.
    expect(r.body.until).toBe('2026-12-26T04:59:59.000Z');
    expect(r.body.untilLabel).toBe('25/12');
    expect(r.body.install.ios.join).toBe('https://testflight.apple.com/join/htFy9rEJ');

    const [codeOp, userOp] = transact();
    expect(codeOp.Update.Key).toEqual({ code: 'ENERGIE-NOV26' });
    expect(codeOp.Update.ConditionExpression).toContain('redemptionCount < maxRedemptions');
    const item = userOp.Put.Item;
    expect(item).toMatchObject({
      email: 'nouveau@example.com', prenom: 'nouveau', timezone: 'America/Toronto', timezoneSource: 'auto', expoPushToken: null,
      profilsActifs: [], actif: true, createdVia: 'club',
      complimentaryUntil: '2026-12-26T04:59:59.000Z', complimentaryLabel: 'Énergie Cardio Plateau',
      acquisition: { code: 'ENERGIE-NOV26', label: 'Énergie Cardio Plateau', partnerType: 'gym' },
    });
    expect(item.firstLoginAt).toBeUndefined();
    expect(item.complimentary).toBeUndefined();
    expect(userOp.Put.ConditionExpression).toBe('attribute_not_exists(userId)');

    const mail = sesMock.commandCalls(SendEmailCommand)[0].args[0].input;
    expect(mail.Destination.ToAddresses).toEqual(['nouveau@example.com']);
    expect(mail.Message.Subject.Data).toBe('Ton accès RedSignal est activé');
    expect(mail.Message.Body.Text.Data).toContain('jusqu\'au 25/12/2026');
    expect(mail.Message.Body.Text.Data).toContain('https://groups.google.com/g/redsignal-beta');
    expect(mail.Message.Body.Text.Data).not.toMatch(/\$|€|prix/i);

    const [ev] = logs('analytics');
    expect(ev).toMatchObject({ event: 'access_code_redeemed', code: 'ENERGIE-NOV26', isNewUser: true, origin: 'web' });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('nouveau@example.com');
  });

  test('utilisateur existant sans accès : mise à jour conditionnelle', async () => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'nouveau@example.com', timezone: 'Europe/Paris',
      abonnement: { status: 'expired', expiresAt: '2026-10-01T00:00:00Z' } }] });
    const r = await call(ok());
    expect(r.status).toBe(200);
    expect(r.body.until).toBe(endOfLocalDay('2026-12-25', 'Europe/Paris'));
    const [, userOp] = transact();
    expect(userOp.Update.Key).toEqual({ userId: 'u1' });
    expect(userOp.Update.ConditionExpression).toContain('attribute_not_exists(acquisition)');
    expect(userOp.Update.UpdateExpression).toContain('acquisition = :a');
    expect(logs('analytics')[0].isNewUser).toBe(false);
  });

  test('SES en panne : activation conservée, emailSent false', async () => {
    sesMock.on(SendEmailCommand).rejects(new Error('MessageRejected'));
    const r = await call(ok());
    expect(r.status).toBe(200);
    expect(r.body.emailSent).toBe(false);
    expect(logs('access_code_email_failed')).toHaveLength(1);
  });

  test('liens d\'installation surchargés par INSTALL_LINKS_JSON', async () => {
    process.env.INSTALL_LINKS_JSON = JSON.stringify({ ios: { mode: 'store', store: 'https://apps.apple.com/app/id1' } });
    const r = await call(ok());
    expect(r.body.install.ios.mode).toBe('store');
    const text = sesMock.commandCalls(SendEmailCommand)[0].args[0].input.Message.Body.Text.Data;
    expect(text).toContain('https://apps.apple.com/app/id1');
    expect(text).not.toContain('testflight.apple.com');
  });
});

describe('1.6.0 : langue (page /club en anglais)', () => {
  test('language en : compte en anglais, date « Dec 25 », email en anglais', async () => {
    const r = await call(ok({ language: 'en' }));
    expect(r.status).toBe(200);
    expect(r.body.untilLabel).toBe('Dec 25');
    const [, userOp] = transact();
    expect(userOp.Put.Item.language).toBe('en');
    const mail = sesMock.commandCalls(SendEmailCommand)[0].args[0].input;
    expect(mail.Message.Subject.Data).not.toBe('Ton accès RedSignal est activé');
    expect(mail.Message.Body.Text.Data).toContain('Dec 25, 2026');
    expect(mail.Message.Body.Text.Data).not.toMatch(/jusqu'au|Installe/);
  });

  test('sans langue : compte en français (comportement 1.5.x)', async () => {
    await call(ok());
    const [, userOp] = transact();
    expect(userOp.Put.Item.language).toBe('fr');
  });

  test('refus traduit en anglais', async () => {
    codeItem = null;
    const en = await call(ok({ language: 'en' }));
    expect(en.status).toBeGreaterThanOrEqual(400);
    expect(en.body.error).toBe(require('../lambdas/auth/i18n').t('en', `redeem.${en.body.code}`));
    expect(en.body.error).not.toMatch(/[àéè]|Ce code|ton /);
  });
});

describe('refus', () => {
  test.each([
    ['email invalide', ok({ email: 'pas-un-email' }), 400, 'invalid_email'],
    ['consentement absent', ok({ consent: false }), 400, 'consent_required'],
    ['code mal formé', ok({ code: '!' }), 404, 'invalid_code'],
    ['code inconnu', ok({ code: 'INCONNU-1' }), 404, 'unknown_code'],
  ])('%s', async (_, body, status, code) => {
    const r = await call(body);
    expect(r.status).toBe(status);
    expect(r.body.code).toBe(code);
    expect(r.body.error).toBeTruthy();
    expect(transact()).toBeNull();
  });

  test.each([
    ['code désactivé', { active: false }, 410, 'expired_code'],
    ['période terminée', { validUntil: '2026-11-20T04:59:59.000Z' }, 410, 'expired_code'],
    ['pas encore valable', { validFrom: '2026-12-01T05:00:00.000Z' }, 410, 'not_yet_valid'],
    ['code complet', { redemptionCount: 200 }, 409, 'code_full'],
  ])('%s', async (_, patch, status, code) => {
    Object.assign(codeItem, patch);
    const r = await call(ok());
    expect(r.status).toBe(status);
    expect(r.body.code).toBe(code);
    expect(transact()).toBeNull();
  });

  test.each([
    ['abonnement store actif', { abonnement: { status: 'active', expiresAt: '2027-01-01T00:00:00Z' } }, 'already_active', 'abonnement'],
    ['accès permanent', { complimentary: true }, 'already_active', 'sans date de fin'],
    ['accès offert en cours', { complimentaryUntil: '2026-12-10T04:59:59.000Z' }, 'already_active', '09/12/2026'],
    ['code déjà utilisé (accès expiré)', { complimentaryUntil: '2026-11-01T04:59:59.000Z', acquisition: { code: 'X', label: 'Club X' } }, 'already_redeemed', 'Club X'],
  ])('%s : 409 générique, détails par email seulement', async (_, fields, code, inEmail) => {
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'nouveau@example.com', ...fields }] });
    const r = await call(ok());
    expect(r.status).toBe(409);
    expect(r.body.code).toBe(code);
    expect(r.body.error).not.toMatch(/\d{2}\/\d{2}/);
    expect(transact()).toBeNull();
    const text = sesMock.commandCalls(SendEmailCommand)[0].args[0].input.Message.Body.Text.Data;
    expect(text).toContain(inEmail);
  });

  test('compte de démo : refusé, aucun email', async () => {
    process.env.REVIEW_EMAILS = 'nouveau@example.com';
    process.env.REVIEW_CODE = 'abcd1234ef';
    const r = await call(ok());
    expect(r.status).toBe(409);
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(0);
    expect(transact()).toBeNull();
  });

  test('course sur le dernier slot : code_full', async () => {
    const err = Object.assign(new Error('cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
    ddbMock.on(TransactWriteCommand).callsFake(() => { codeItem.redemptionCount = 200; throw err; });
    const r = await call(ok());
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('code_full');
    expect(sesMock.commandCalls(SendEmailCommand)).toHaveLength(0);
  });

  test('course sur l\'utilisateur : already_redeemed', async () => {
    const err = Object.assign(new Error('cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
    });
    ddbMock.on(TransactWriteCommand).rejects(err);
    const r = await call(ok());
    expect(r.body.code).toBe('already_redeemed');
  });
});

describe('anti-abus', () => {
  test('5 codes inexistants depuis une IP : 429 même avec un bon code', async () => {
    for (let i = 0; i < 5; i++) expect((await call(ok({ code: `FAUX-${i}`, email: `a${i}@b.com` }))).status).toBe(404);
    const r = await call(ok());
    expect(r.status).toBe(429);
    expect(r.body.code).toBe('too_many_attempts');
    // Une autre IP n'est pas bloquée.
    expect((await call(ok(), '5.6.7.8')).status).toBe(200);
  });

  test('plus de 10 requêtes par IP : 429', async () => {
    codeItem.active = false;
    for (let i = 0; i < 10; i++) await call(ok({ email: `x${i}@b.com` }));
    expect((await call(ok({ email: 'y@b.com' }))).status).toBe(429);
  });

  test('plus de 3 requêtes par email : 429', async () => {
    codeItem.active = false;
    for (let i = 0; i < 3; i++) await call(ok(), `9.9.9.${i}`);
    expect((await call(ok(), '9.9.9.9')).status).toBe(429);
  });

  test('clés de limite hachées, sans IP ni email en clair, avec kind', async () => {
    await call(ok());
    const keys = Object.keys(rlCounts);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k).toMatch(/^redeem_rl#/);
      expect(k).not.toContain('1.2.3.4');
      expect(k).not.toContain('example.com');
    }
    const upd = ddbMock.commandCalls(UpdateCommand).find(c => c.args[0].input.TableName === 'discipline_magic_tokens');
    expect(upd.args[0].input.ExpressionAttributeValues[':k']).toBe('redeem_rl');
  });
});

describe('première connexion d\'un compte créé par /club', () => {
  test('magic link vérifié : firstLoginAt posé, first_login journalisé avec le code', async () => {
    ddbMock.on(GetCommand, { TableName: 'discipline_magic_tokens' })
      .resolves({ Item: { token: 't', email: 'club@example.com', ttl: Math.floor(NOW / 1000) + 600 } });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand, { TableName: 'discipline_users' }).resolves({});
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u9', email: 'club@example.com', createdVia: 'club', acquisition: { code: 'ENERGIE-NOV26' } }] });
    const r = await handler({ rawPath: '/auth/verify', body: JSON.stringify({ token: 't' }) });
    expect(r.statusCode).toBe(200);
    const upd = ddbMock.commandCalls(UpdateCommand).find(c => c.args[0].input.TableName === 'discipline_users');
    expect(upd.args[0].input.UpdateExpression).toBe('SET firstLoginAt = :now');
    expect(logs('analytics')[0]).toMatchObject({ event: 'first_login', userId: 'u9', code: 'ENERGIE-NOV26' });
  });

  test('compte classique existant : aucune écriture', async () => {
    ddbMock.on(GetCommand, { TableName: 'discipline_magic_tokens' })
      .resolves({ Item: { token: 't', email: 'old@example.com', ttl: Math.floor(NOW / 1000) + 600 } });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u8', email: 'old@example.com' }] });
    await handler({ rawPath: '/auth/verify', body: JSON.stringify({ token: 't' }) });
    expect(ddbMock.commandCalls(UpdateCommand).filter(c => c.args[0].input.TableName === 'discipline_users')).toHaveLength(0);
  });

  test('nouveau compte par magic link : firstLoginAt = dateCreation', async () => {
    ddbMock.on(GetCommand, { TableName: 'discipline_magic_tokens' })
      .resolves({ Item: { token: 't', email: 'neuf@example.com', ttl: Math.floor(NOW / 1000) + 600 } });
    ddbMock.on(PutCommand).resolves({});
    await handler({ rawPath: '/auth/verify', body: JSON.stringify({ token: 't' }) });
    const put = ddbMock.commandCalls(PutCommand).find(c => c.args[0].input.TableName === 'discipline_users');
    expect(put.args[0].input.Item.firstLoginAt).toBe(put.args[0].input.Item.dateCreation);
  });
});

describe('modules purs', () => {
  test('codeState', () => {
    expect(codeState(null, NOW)).toBe('unknown_code');
    expect(codeState(CODE, NOW)).toBe('ok');
    expect(codeState({ ...CODE, maxRedemptions: undefined }, NOW)).toBe('ok');
  });

  test('fin de journée locale, y compris changement d\'heure', () => {
    expect(endOfLocalDay('2026-07-01', 'America/Montreal')).toBe('2026-07-02T03:59:59.000Z');
    expect(endOfLocalDay('2026-03-08', 'America/Montreal')).toBe('2026-03-09T03:59:59.000Z');
    expect(endOfLocalDay('2026-11-01', 'America/Montreal')).toBe('2026-11-02T04:59:59.000Z');
    // 23:30 à Montréal le 24/11 = déjà le 25/11 en UTC : la date locale compte.
    expect(accessEndFromNow(1, 'America/Montreal', Date.parse('2026-11-25T04:30:00Z'))).toBe('2026-11-26T04:59:59.000Z');
    expect(formatDayMonth('2026-12-26T04:59:59.000Z', 'America/Montreal', true)).toBe('25/12/2026');
    expect(() => endOfLocalDay('2026-02-30')).toThrow();
  });

  test('étapes d\'installation Android : groupe, test, Play Store', () => {
    const s = installSteps(require('../lambdas/auth/install-links.json'));
    expect(s.ios.map(x => x.url)).toEqual(['https://apps.apple.com/app/testflight/id899247664', 'https://testflight.apple.com/join/htFy9rEJ']);
    expect(s.android).toHaveLength(3);
  });

  test('email échappé (libellé avec HTML)', () => {
    const m = welcomeEmail({ email: 'a@b.com', label: '<b>Club</b>', untilLabel: '01/01/2027' });
    expect(m.html).toContain('&lt;b&gt;Club&lt;/b&gt;');
  });
});

describe('préflight CORS (page /club)', () => {
  test('OPTIONS au format Function URL : 200 avec les en-têtes CORS', async () => {
    const res = await handler({ rawPath: '/access-codes/redeem', requestContext: { http: { method: 'OPTIONS' } } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
    expect(res.headers['Access-Control-Allow-Methods']).toContain('POST');
  });
});
