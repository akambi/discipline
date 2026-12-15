'use strict';

// 1.6.0 — rappel de midi (lambdas/push-reminder) dans la langue du compte :
// la question de l'IA n'est reprise que si elle a été écrite dans cette langue.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');

const TZ = 'America/Toronto';
const nowHHMM = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const SIGNAL = { taskId: 't1', signal: 'critique', content: 'Envoyer la facture', question: 'As-tu envoyé la facture ?' };

let sent;

async function run(user, signauxItem) {
  jest.resetModules();
  sent = [];
  jest.doMock('../lambdas/push-reminder/expo-push', () => ({
    sendExpoPush: jest.fn(async messages => { sent.push(...messages); return messages.map(() => ({ status: 'ok' })); }),
  }));
  const lib = require('../lambdas/push-reminder/node_modules/@aws-sdk/lib-dynamodb');
  const ddb = mockClient(lib.DynamoDBDocumentClient);
  ddb.on(lib.ScanCommand).resolves({ Items: [{
    userId: 'u1', actif: true, complimentary: true, timezone: TZ, heureRappelSignal: nowHHMM(),
    expoPushToken: 'ExponentPushToken[abc]', ...user,
  }] });
  ddb.on(lib.GetCommand).resolves({ Item: { userId: 'u1', date: today(), signaux: [SIGNAL], ...signauxItem } });
  ddb.on(lib.UpdateCommand).resolves({});
  const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await require('../lambdas/push-reminder/index').handler();
  } finally {
    logSpy.mockRestore();
  }
  return sent;
}

const i18n = require('../lambdas/api/i18n');

test('compte français, priorités calculées sans langue (1.5.x) : question française, comme avant', async () => {
  const [m] = await run({}, {});
  expect(m.title).toBe(i18n.t('fr', 'push.reminder.title'));
  expect(m.body).toBe('As-tu envoyé la facture ?');
});

test('compte anglais, priorités calculées en anglais : question de l\'IA', async () => {
  const [m] = await run({ language: 'en' }, { langue: 'en', signaux: [{ ...SIGNAL, content: 'Send the invoice', question: 'Did you send the invoice?' }] });
  expect(m.title).toBe(i18n.t('en', 'push.reminder.title'));
  expect(m.body).toBe('Did you send the invoice?');
});

test('compte passé en anglais après le calcul (question en français) : jamais la question française', async () => {
  const [m] = await run({ language: 'en' }, {});
  expect(m.title).toBe(i18n.t('en', 'push.reminder.title'));
  expect(m.body).toBe('Envoyer la facture');
  expect(m.body).not.toMatch(/As-tu/);
});
