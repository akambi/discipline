'use strict';

// 1.5.1 — logique de useSpeechInput (mobile/lib/speechPermission.ts) et
// module de fuseau de l'app (mobile/lib/timezone.ts). Compilés à la volée.

const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');

let S, T;
beforeAll(() => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-input-'));
  execFileSync(path.join(__dirname, '../mobile/node_modules/.bin/tsc'), [
    path.join(__dirname, '../mobile/lib/speechPermission.ts'),
    path.join(__dirname, '../mobile/lib/timezone.ts'),
    '--outDir', out, '--module', 'commonjs', '--target', 'es2019', '--skipLibCheck',
  ]);
  S = require(path.join(out, 'speechPermission.js'));
  T = require(path.join(out, 'timezone.js'));
});

function makeDeps({ perm, afterRequest, explain = true, blocked = 'settings' }) {
  const state = { perm };
  const calls = [];
  const deps = {
    getPermissions:     jest.fn(async () => state.perm),
    requestPermissions: jest.fn(async () => { state.perm = afterRequest; return afterRequest; }),
    explain:            jest.fn(async () => explain),
    showBlocked:        jest.fn(async () => blocked),
    openSettings:       jest.fn(),
    writeInstead:       jest.fn(),
    begin:              jest.fn(),
    track:              jest.fn((e, p) => calls.push([e, p])),
  };
  return { deps, state, events: () => calls.map(c => c[0]) };
}

const GRANTED  = { granted: true,  canAskAgain: true };
const ASKABLE  = { granted: false, canAskAgain: true };
const BLOCKED  = { granted: false, canAskAgain: false };

describe('startWithPermission', () => {
  test('accordée : démarre sans rien demander', async () => {
    const { deps, events } = makeDeps({ perm: GRANTED });
    expect(await S.startWithPermission(deps, 'capture')).toBe('started');
    expect(deps.begin).toHaveBeenCalledTimes(1);
    expect(deps.explain).not.toHaveBeenCalled();
    expect(deps.requestPermissions).not.toHaveBeenCalled();
    expect(events()).toEqual([]);
  });

  test('jamais demandée → explication → demande → acceptée : démarre aussitôt', async () => {
    const { deps, events } = makeDeps({ perm: ASKABLE, afterRequest: GRANTED });
    expect(await S.startWithPermission(deps, 'capture')).toBe('started');
    expect(deps.explain).toHaveBeenCalledTimes(1);
    expect(deps.requestPermissions).toHaveBeenCalledTimes(1);
    expect(deps.begin).toHaveBeenCalledTimes(1); // pas de second appui
    expect(events()).toEqual(['mic_permission_prompt_shown', 'mic_permission_granted']);
  });

  test('« Plus tard » : aucune demande système', async () => {
    const { deps } = makeDeps({ perm: ASKABLE, explain: false });
    expect(await S.startWithPermission(deps)).toBe('later');
    expect(deps.requestPermissions).not.toHaveBeenCalled();
    expect(deps.begin).not.toHaveBeenCalled();
  });

  test('refus redemandable : nouvel appui → nouvelle demande', async () => {
    const { deps, state, events } = makeDeps({ perm: ASKABLE, afterRequest: ASKABLE });
    expect(await S.startWithPermission(deps)).toBe('denied');
    expect(events()).toContain('mic_permission_denied');
    deps.requestPermissions.mockImplementation(async () => { state.perm = GRANTED; return GRANTED; });
    expect(await S.startWithPermission(deps)).toBe('started');
    expect(deps.requestPermissions).toHaveBeenCalledTimes(2);
  });

  test('refus définitif : message, « Ouvrir les réglages »', async () => {
    const { deps, events } = makeDeps({ perm: BLOCKED, blocked: 'settings' });
    expect(await S.startWithPermission(deps, 'rituel')).toBe('settings');
    expect(deps.requestPermissions).not.toHaveBeenCalled();
    expect(deps.openSettings).toHaveBeenCalledTimes(1);
    expect(events()).toEqual(['mic_settings_opened']);
  });

  test('refus définitif : « Écrire plutôt » donne le focus au champ', async () => {
    const { deps } = makeDeps({ perm: BLOCKED, blocked: 'write' });
    expect(await S.startWithPermission(deps)).toBe('write');
    expect(deps.writeInstead).toHaveBeenCalledTimes(1);
    expect(deps.begin).not.toHaveBeenCalled();
  });

  test('retour des réglages avec le micro activé : la dictée marche sans redémarrage', async () => {
    const { deps, state, events } = makeDeps({ perm: BLOCKED, blocked: 'settings' });
    await S.startWithPermission(deps);
    state.perm = GRANTED; // activé dans l'app Réglages
    const p = await S.refreshAfterResume(deps, true, 'capture');
    expect(p.granted).toBe(true);
    expect(events()).toContain('mic_permission_granted');
    expect(await S.startWithPermission(deps)).toBe('started');
  });

  test('retour sans activation : rien n\'est journalisé comme accordé', async () => {
    const { deps, events } = makeDeps({ perm: BLOCKED });
    await S.refreshAfterResume(deps, true);
    expect(events()).not.toContain('mic_permission_granted');
  });
});

describe('messages d\'erreur', () => {
  test('jamais de message technique brut', () => {
    for (const code of ['network', 'audio-capture', 'busy', 'client', 'unknown', 'bad-grammar', 'not-allowed', undefined, 'Missing RECORD_AUDIO permissions']) {
      const m = S.speechErrorMessage(code);
      expect(m).toEqual(expect.any(String));
      expect(m).not.toMatch(/RECORD_AUDIO|permission|error|Erreur :/i);
    }
    expect(S.speechErrorMessage('aborted')).toBeNull();
  });

  test('erreurs inattendues journalisées, pas les attendues', () => {
    expect(S.isUnexpectedSpeechError('network')).toBe(true);
    expect(S.isUnexpectedSpeechError('client')).toBe(true);
    expect(S.isUnexpectedSpeechError('no-speech')).toBe(false);
    expect(S.isUnexpectedSpeechError('aborted')).toBe(false);
  });

  test('textes de la spec', () => {
    expect(S.EXPLAIN_MESSAGE).toBe('RedSignal a besoin du micro pour que tu puisses dicter tes tâches. Ta voix est transcrite pour créer tes tâches.');
    expect(S.BLOCKED_MESSAGE).toBe('Le micro est désactivé pour RedSignal. Active-le dans les réglages pour dicter, ou écris ta tâche ci-dessous.');
  });
});

describe('fuseaux de l\'app', () => {
  test('fuseaux courants, tous valides', () => {
    expect(T.COMMON_TIMEZONES.map(o => o.label)).toEqual(['Montréal / Toronto', 'Paris', 'Bruxelles', 'Genève', 'Dakar', 'Abidjan', 'Casablanca']);
    for (const o of T.searchTimezones('a')) expect(() => new Intl.DateTimeFormat('en', { timeZone: o.tz })).not.toThrow();
  });

  test('recherche sans accents, par ville ou identifiant', () => {
    expect(T.searchTimezones('geneve').map(o => o.tz)).toContain('Europe/Zurich');
    expect(T.searchTimezones('Lome').map(o => o.tz)).toContain('Africa/Lome');
    expect(T.searchTimezones('kolkata').map(o => o.tz)).toContain('Asia/Kolkata');
    expect(T.searchTimezones('')).toBe(T.COMMON_TIMEZONES);
  });

  test('libellé et fuseau de l\'appareil', () => {
    expect(T.timezoneLabel('Europe/Paris')).toBe('Paris');
    expect(T.timezoneLabel('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos Aires');
    expect(T.getDeviceTimezone()).toMatch(/\//);
  });
});

// ─── 1.6.0 : anglais (le français reste la valeur par défaut) ───────────────

describe('anglais', () => {
  test('messages d\'erreur de dictée', () => {
    expect(S.speechErrorMessage('no-speech', 'en')).toMatch(/^I didn't hear anything/);
    expect(S.speechErrorMessage('inconnu', 'en')).toMatch(/^Dictation didn't work/);
    expect(S.speechErrorMessage('aborted', 'en')).toBeNull();
    expect(S.speechErrorMessage('no-speech')).toMatch(/^Je n'ai rien entendu/);
  });

  test('textes d\'autorisation du micro', () => {
    expect(S.speechTexts('fr').explainMessage).toBe(S.EXPLAIN_MESSAGE);
    expect(S.speechTexts().blockedMessage).toBe(S.BLOCKED_MESSAGE);
    expect(S.speechTexts('en').explainTitle).toBe('Dictate with the mic');
    expect(Object.keys(S.speechTexts('en')).sort()).toEqual(Object.keys(S.speechTexts('fr')).sort());
  });

  test('fuseaux : noms anglais, recherche dans les deux langues', () => {
    expect(T.timezoneLabel('Europe/London', 'en')).toBe('London');
    expect(T.timezoneLabel('Europe/London')).toBe('Londres');
    expect(T.searchTimezones('londres', [], 'en').map(o => o.label)).toContain('London');
    expect(T.searchTimezones('london').map(o => o.label)).toContain('Londres');
    expect(T.searchTimezones('', [], 'en').map(o => o.label)).toContain('Brussels');
  });
});
