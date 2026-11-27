'use strict';

// Intégration Alexa et modèle 1.5.0. Alexa n'appelle aucune route de l'API :
// elle lit DynamoDB (signaux, tâches, réalisations) et invoque pilotage-soir.
// Seule dépendance au modèle des réalisations : le titre lu par
// CheckSignalRougeNonHandler (objectifEmotionnel n'est plus écrit en 1.5.0).

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');
const { createFakeDynamo } = require('./helpers/fakeDynamo');

const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'; // DISCIPLINE_USER_ID par défaut

let db, spoken;

function handlerInput(session = {}) {
  spoken = null;
  let sa = { ...session };
  return {
    requestEnvelope: { request: { type: 'IntentRequest', intent: { name: 'AMAZON.NoIntent' } } },
    attributesManager: { getSessionAttributes: () => sa, setSessionAttributes: v => { sa = v; } },
    responseBuilder: {
      speak(t) { spoken = t; return this; },
      reprompt() { return this; },
      withShouldEndSession() { return this; },
      getResponse() { return { spoken }; },
    },
  };
}

function setup() {
  jest.resetModules();
  const lib = require('../lambdas/alexa/node_modules/@aws-sdk/lib-dynamodb');
  db = createFakeDynamo();
  db.install(mockClient(lib.DynamoDBDocumentClient), lib);
}

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); jest.resetModules(); });

describe('CheckSignalRougeNonHandler', () => {
  test('réalisation clarifiée (1.5.0) : lit le titre', async () => {
    setup();
    db.put('discipline_profils', { userId: USER, profilId: 'condo', title: 'Acheter un condo à Montréal d\'ici juin 2028', actif: true });
    const { CheckSignalRougeNonHandler } = require('../lambdas/alexa/intents/CheckSignalRougeIntent');
    await CheckSignalRougeNonHandler.handle(handlerInput({ checkSignalRouge: { profilLie: 'condo' } }));
    expect(spoken).toBe('Tu retardes Acheter un condo à Montréal d\'ici juin 2028. Fais-le maintenant, avant autre chose.');
  });

  test('réalisation jamais clarifiée : objectifEmotionnel, puis repli générique', async () => {
    setup();
    db.put('discipline_profils', { userId: USER, profilId: 'achat', objectifEmotionnel: 'Achat maison', actif: true });
    const { CheckSignalRougeNonHandler, nomRealisation } = require('../lambdas/alexa/intents/CheckSignalRougeIntent');
    await CheckSignalRougeNonHandler.handle(handlerInput({ checkSignalRouge: { profilLie: 'achat' } }));
    expect(spoken).toContain('Tu retardes Achat maison.');
    await CheckSignalRougeNonHandler.handle(handlerInput({ checkSignalRouge: { profilLie: 'supprimee' } }));
    expect(spoken).toContain('Tu retardes ton objectif principal.');
    expect(nomRealisation({ title: '  ', nom: 'Ancien nom' })).toBe('Ancien nom');
  });
});

describe('LireSignauxIntent', () => {
  test('lit les priorités créées par l\'onboarding 1.5.0 (même format de signaux)', async () => {
    setup();
    const offset = parseInt(process.env.TIMEZONE_OFFSET || '-4', 10);
    const today = new Date(Date.now() + offset * 3600e3).toISOString().slice(0, 10);
    db.put('discipline_signaux_soir', {
      userId: USER, date: today, source: 'onboarding',
      signaux: [
        { taskId: 'a', content: 'Lister mes dépenses', signal: 'critique', raison: 'r', profilLie: 'condo', nonNegociableLie: null, question: 'As-tu ?' },
        { taskId: 'b', content: 'Appeler ma banque', signal: 'important', raison: 'r', profilLie: 'condo', nonNegociableLie: null, question: 'As-tu ?' },
      ],
    });
    const { LireSignauxIntentHandler } = require('../lambdas/alexa/intents/LireSignauxIntent');
    await LireSignauxIntentHandler.handle(handlerInput());
    expect(spoken).toContain('Lister mes dépenses');
    expect(spoken).toContain('Appeler ma banque');
  });
});

describe('pilotage-soir invoqué par Alexa', () => {
  test('la charge utile { userId } seule reste acceptée (lendemain, source soir)', async () => {
    jest.resetModules();
    const lib = require('../lambdas/pilotage-soir/node_modules/@aws-sdk/lib-dynamodb');
    db = createFakeDynamo();
    db.install(mockClient(lib.DynamoDBDocumentClient), lib);
    db.put('discipline_users', { userId: USER, complimentary: true, timezone: 'UTC', actif: true });
    jest.doMock('../lambdas/pilotage-soir/computeSignaux', () => ({ computeSignaux: jest.fn().mockResolvedValue([]) }));
    jest.doMock('../lambdas/pilotage-soir/generateSuggestions', () => ({ generateSuggestions: jest.fn().mockResolvedValue([]) }));
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const res = await require('../lambdas/pilotage-soir/index').handler({ userId: USER });
    expect(res).toMatchObject({ userId: USER, empty: true });
    expect(res.date).toBe(new Date(Date.now() + 86400e3).toISOString().slice(0, 10));
  });
});
