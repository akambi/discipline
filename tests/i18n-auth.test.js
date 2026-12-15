'use strict';

// 1.6.0 — langue à la connexion (lambdas/auth) : email du lien magique,
// langue gardée sur le jeton puis donnée au nouveau compte ; comptes existants
// inchangés (null renvoyé à l'app = rester en français).

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } =
  require('../lambdas/auth/node_modules/@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand } = require('../lambdas/auth/node_modules/@aws-sdk/client-ses');

const ddbMock = mockClient(DynamoDBDocumentClient);
const sesMock = mockClient(SESClient);
let handler, logSpy;

beforeAll(() => {
  process.env.DISCIPLINE_JWT_SECRET = 'test-secret';
  delete process.env.REVIEW_EMAIL;
  delete process.env.REVIEW_EMAILS;
  handler = require('../lambdas/auth/index').handler;
});

beforeEach(() => {
  ddbMock.reset();
  sesMock.reset();
  ddbMock.on(PutCommand).resolves({});
  ddbMock.on(UpdateCommand).resolves({});
  ddbMock.on(QueryCommand).resolves({ Items: [] });
  sesMock.on(SendEmailCommand).resolves({});
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => logSpy.mockRestore());

const call = (path, body, headers = {}) =>
  handler({ rawPath: path, requestContext: { http: { method: 'POST' } }, headers, body: JSON.stringify(body) })
    .then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
const sentEmail = () => sesMock.commandCalls(SendEmailCommand)[0]?.args[0].input;
const putItem = table => ddbMock.commandCalls(PutCommand).map(c => c.args[0].input).find(i => i.TableName?.includes(table))?.Item;
const createdUser = () => ddbMock.commandCalls(PutCommand).map(c => c.args[0].input).find(i => i.Item?.userId)?.Item;
const token = (language) => ddbMock.on(GetCommand, { Key: { token: 'tok' } })
  .resolves({ Item: { token: 'tok', email: 'new@example.com', ttl: Math.floor(Date.now() / 1000) + 600, ...(language ? { language } : {}) } });

describe('POST /auth/magic-link', () => {
  test('langue en : email en anglais, lien web ?lang=en, langue gardée sur le jeton', async () => {
    const r = await call('/auth/magic-link', { email: 'new@example.com', language: 'en' });
    expect(r.status).toBe(200);
    const mail = sentEmail();
    expect(mail.Message.Subject.Data).toBe(require('../lambdas/auth/i18n').t('en', 'email.magic.subject'));
    expect(mail.Message.Body.Html.Data).toMatch(/verify\?token=[0-9a-f]+&lang=en/);
    expect(putItem('token')).toMatchObject({ language: 'en' });
  });

  test('sans langue (app 1.5.x) : email français inchangé, jeton en fr', async () => {
    await call('/auth/magic-link', { email: 'new@example.com' });
    const mail = sentEmail();
    expect(mail.Message.Subject.Data).toBe(require('../lambdas/auth/i18n').t('fr', 'email.magic.subject'));
    expect(mail.Message.Body.Html.Data).not.toMatch(/lang=en/);
    expect(putItem('token')).toMatchObject({ language: 'fr' });
  });

  test('Accept-Language seul suffit', async () => {
    await call('/auth/magic-link', { email: 'new@example.com' }, { 'accept-language': 'en-US' });
    expect(putItem('token')).toMatchObject({ language: 'en' });
  });

  test('erreur traduite selon Accept-Language', async () => {
    const en = await call('/auth/magic-link', { email: 'pas-un-email' }, { 'accept-language': 'en' });
    expect(en.body.error).toBe('Invalid email address.');
    const fr = await call('/auth/magic-link', { email: 'pas-un-email' });
    expect(fr.body.error).toBe('Email invalide');
  });
});

describe('POST /auth/verify', () => {
  test('nouveau compte : langue du jeton', async () => {
    token('en');
    const r = await call('/auth/verify', { token: 'tok', timezone: 'America/Toronto' });
    expect(r.status).toBe(200);
    expect(createdUser()).toMatchObject({ language: 'en' });
    expect(r.body.language).toBe('en');
  });

  test('nouveau compte sans langue nulle part : français', async () => {
    token();
    await call('/auth/verify', { token: 'tok' });
    expect(createdUser()).toMatchObject({ language: 'fr' });
  });

  test('compte existant sans langue (avant 1.6.0) : rien n\'est écrit, null renvoyé', async () => {
    token('en');
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'new@example.com', prenom: 'n', timezone: 'America/Toronto' }] });
    const r = await call('/auth/verify', { token: 'tok' });
    expect(r.status).toBe(200);
    expect(r.body.language).toBeNull();
    expect(createdUser()).toBeUndefined();
    const writes = ddbMock.commandCalls(UpdateCommand).map(c => JSON.stringify(c.args[0].input));
    expect(writes.join()).not.toMatch(/language/);
  });

  test('compte existant en anglais : langue renvoyée', async () => {
    token();
    ddbMock.on(QueryCommand).resolves({ Items: [{ userId: 'u1', email: 'new@example.com', prenom: 'n', timezone: 'America/Toronto', language: 'en' }] });
    const r = await call('/auth/verify', { token: 'tok' });
    expect(r.body.language).toBe('en');
  });
});
