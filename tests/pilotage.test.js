'use strict';

// discipline-pilotage-soir — réécrit pour la 1.5.0 : la version précédente du
// fichier était corrompue dans le dépôt depuis 8b6d8e7.

process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
delete process.env.AWS_PROFILE;
delete process.env.AWS_SESSION_TOKEN;

const { mockClient } = require('aws-sdk-client-mock');

const LIB = '../lambdas/pilotage-soir/node_modules/@aws-sdk/lib-dynamodb';

const PREMIUM = { userId: 'aka', actif: true, complimentary: true, timezone: 'UTC' };
const FREE    = { userId: 'free', actif: true, timezone: 'UTC' };

const DOMINANT   = { userId: 'aka', profilId: 'achat_maison', nom: 'Acheter maison', priorite: 1, actif: true, nonNegociables: [] };
const SECONDAIRE = { userId: 'aka', profilId: 'ca_reussir_etranger', nom: 'Réussir à l\'étranger', priorite: 2, actif: true, nonNegociables: [] };

const TASKS = [
  { userId: 'aka', taskId: 't1', content: 'Appeler le courtier', statut: 'en_cours', profilLie: 'achat_maison' },
  { userId: 'aka', taskId: 't2', content: 'Monter la vidéo', statut: 'en_cours', profilLie: 'ca_reussir_etranger' },
];
const SIGNAUX = [
  { taskId: 't1', content: 'Appeler le courtier', signal: 'critique', raison: 'r', profilLie: 'achat_maison', nonNegociableLie: null, question: 'As-tu appelé le courtier ?' },
];

let ddbMock, lib, mockCompute, mockGenerate, handler;

function setup({ users = [PREMIUM], tasks = TASKS, profils = [DOMINANT, SECONDAIRE], suggestions = [] } = {}) {
  jest.resetModules();
  lib = require(LIB);
  ddbMock = mockClient(lib.DynamoDBDocumentClient);
  ddbMock.on(lib.ScanCommand).callsFake(input => ({
    Items: input.ExpressionAttributeValues[':uid'] ? users.filter(u => u.userId === input.ExpressionAttributeValues[':uid']) : users,
  }));
  ddbMock.on(lib.QueryCommand).callsFake(input => {
    if (input.TableName === 'discipline_profils') return { Items: profils };
    if (input.TableName === 'discipline_task_suggestions') return { Items: suggestions };
    // discipline_tasks : tâches actives, ou historique des tâches terminées d'un profil
    if (input.ExpressionAttributeValues[':active']) return { Items: tasks };
    return { Items: [] };
  });
  ddbMock.on(lib.PutCommand).resolves({});
  ddbMock.on(lib.UpdateCommand).resolves({});
  mockCompute  = jest.fn().mockResolvedValue(SIGNAUX);
  mockGenerate = jest.fn().mockResolvedValue([{ content: 'Prendre rendez-vous à la banque', category: 'revenu' }]);
  jest.doMock('../lambdas/pilotage-soir/computeSignaux', () => ({ computeSignaux: mockCompute }));
  jest.doMock('../lambdas/pilotage-soir/generateSuggestions', () => ({ generateSuggestions: mockGenerate }));
  handler = require('../lambdas/pilotage-soir/index').handler;
}

function puts(table) {
  return ddbMock.commandCalls(lib.PutCommand).map(c => c.args[0].input).filter(i => i.TableName === table);
}

let logSpy;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { logSpy.mockRestore(); jest.resetModules(); });

test('un utilisateur : 3 priorités calculées et enregistrées pour demain', async () => {
  setup();
  const res = await handler({ userId: 'aka' });

  expect(mockCompute).toHaveBeenCalledWith(DOMINANT, SECONDAIRE, TASKS, expect.objectContaining({ date_du_jour: expect.any(String), fuseau: 'UTC' }));
  expect(res.signaux).toEqual(SIGNAUX);
  const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  const [item] = puts('discipline_signaux_soir').map(p => p.Item);
  expect(item).toMatchObject({ userId: 'aka', date: tomorrow, signaux: SIGNAUX, signauxInitiaux: SIGNAUX, source: 'soir' });
});

test('dayOffset 0 et source manuel (recalcul)', async () => {
  setup();
  const res = await handler({ userId: 'aka', dayOffset: 0, source: 'manuel' });
  expect(res.date).toBe(new Date().toISOString().slice(0, 10));
  expect(puts('discipline_signaux_soir')[0].Item.source).toBe('manuel');
});

test('non premium : aucun appel IA', async () => {
  setup({ users: [FREE] });
  const res = await handler({ userId: 'free' });
  expect(res).toMatchObject({ skipped: 'non_premium' });
  expect(mockCompute).not.toHaveBeenCalled();
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('aucune tâche active : rien à prioriser, mais des suggestions pour chaque réalisation vide', async () => {
  setup({ tasks: [] });
  const res = await handler({ userId: 'aka' });
  expect(res).toMatchObject({ empty: true, signaux: [] });
  expect(mockCompute).not.toHaveBeenCalled();
  expect(mockGenerate).toHaveBeenCalledTimes(2);
  expect(puts('discipline_task_suggestions').map(p => p.Item)).toEqual(expect.arrayContaining([
    expect.objectContaining({ profilId: 'achat_maison', content: 'Prendre rendez-vous à la banque', statut: 'pending' }),
  ]));
});

test('suggestion déjà en attente : pas de nouvelle génération', async () => {
  setup({ tasks: [], profils: [DOMINANT], suggestions: [{ profilId: 'achat_maison', statut: 'pending' }] });
  await handler({ userId: 'aka' });
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('contrainte de plus de 30 jours : confirmation demandée au lieu de régénérer', async () => {
  const old = new Date(Date.now() - 31 * 86400e3).toISOString();
  setup({ tasks: [], profils: [{ ...DOMINANT, contrainte: 'financement', contrainteDate: old }] });
  await handler({ userId: 'aka' });
  expect(mockGenerate).not.toHaveBeenCalled();
  const update = ddbMock.commandCalls(lib.UpdateCommand)[0].args[0].input;
  expect(update.UpdateExpression).toContain('besoinConfirmationContrainte');
});

test('tâches d\'une réalisation en pause : exclues du calcul', async () => {
  const pausee = { ...SECONDAIRE, actif: false, status: 'en_pause' };
  setup({ profils: [DOMINANT, pausee] });
  await handler({ userId: 'aka' });
  expect(mockCompute).toHaveBeenCalledWith(DOMINANT, null, [TASKS[0]], expect.any(Object));
});

test('cron : seuls les utilisateurs premium sont traités', async () => {
  setup({ users: [PREMIUM, FREE] });
  const res = await handler({});
  expect(res.processed).toBe(1);
  expect(mockCompute).toHaveBeenCalledTimes(1);
});
