'use strict';

// Appels Anthropic existants (capture, priorités, suggestions) avec
// @anthropic-ai/sdk 1.x : la requête HTTP réellement construite par le SDK
// est interceptée (fetch), sans réseau ni clé.

process.env.ANTHROPIC_API_KEY = 'sk-ant-test';

const calls = [];

function messageResponse(text) {
  return {
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-4-6',
    content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

function stubFetch(text) {
  calls.length = 0;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
    return new Response(JSON.stringify(messageResponse(text)), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

function expectSdkRequest() {
  expect(calls).toHaveLength(1);
  const [c] = calls;
  expect(c.url).toBe('https://api.anthropic.com/v1/messages');
  expect(c.headers.get('anthropic-version')).toBe('2026-10-21');
  expect(c.headers.get('authorization')).toBe('Bearer sk-ant-test');
  expect(c.body.model).toBe('claude-sonnet-4-6');
  expect(c.body).not.toHaveProperty('temperature');
  return c.body;
}

afterEach(() => { jest.restoreAllMocks(); jest.resetModules(); });

test('capture : extractTask', async () => {
  stubFetch('{"category":"revenu","deadline":null,"profilLie":"achat_maison","nonNegociableLie":null}');
  const { extractTask } = require('../lambdas/capture/extractTask');
  const res = await extractTask('Appeler le courtier', [{ profilId: 'achat_maison', nom: 'Acheter maison' }]);
  expect(res).toEqual({ category: 'revenu', deadline: null, profilLie: 'achat_maison', nonNegociableLie: null });
  const body = expectSdkRequest();
  expect(body.messages[0].content).toContain('Appeler le courtier');
});

test('priorités : computeSignaux', async () => {
  const signaux = [1, 2, 3, 4].map(i => ({ taskId: `t${i}`, content: `c${i}`, signal: 'important', raison: 'r', profilLie: null, nonNegociableLie: null, question: 'As-tu ?' }));
  stubFetch(JSON.stringify(signaux));
  const { computeSignaux } = require('../lambdas/pilotage-soir/computeSignaux');
  const res = await computeSignaux({ profilId: 'achat_maison' }, null, [{ taskId: 't1', content: 'c1' }]);
  expect(res).toHaveLength(3);
  expectSdkRequest();
});

test.each(['api', 'pilotage-soir'])('suggestions : generateSuggestions (%s)', async dir => {
  stubFetch('[{"content":"Prendre rendez-vous à la banque","category":"revenu"},{"content":"Lister mes dépenses","category":"personnel"}]');
  const { generateSuggestions } = require(`../lambdas/${dir}/generateSuggestions`);
  const res = await generateSuggestions({ nom: 'Acheter maison', contrainte: 'financement', contrainteDate: new Date().toISOString() });
  expect(res.map(s => s.content)).toEqual(['Prendre rendez-vous à la banque', 'Lister mes dépenses']);
  const body = expectSdkRequest();
  expect(body.messages[0].content).toContain('financement');
  // Dispositifs publics : piste à vérifier sur la source officielle, jamais un conseil personnalisé.
  expect(body.messages[0].content).toContain('piste à vérifier sur la source officielle');
  expect(body.messages[0].content).toContain("ce n'est pas un conseil financier personnalisé");
});

test('réponse non JSON : erreur explicite (comportement inchangé)', async () => {
  stubFetch('Désolé, je ne peux pas.');
  const { extractTask } = require('../lambdas/capture/extractTask');
  await expect(extractTask('x', [])).rejects.toThrow('Réponse Claude invalide');
});
