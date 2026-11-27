'use strict';

// v1.4.0 — scripts d'administration : scripts/access-codes.js et
// dynamo/set-complimentary.js (--until).

const QRCode = require('qrcode');
const { parseArgs, buildCodeItem, codeStatus, computeStats, clubUrl } = require('../scripts/access-codes');
const setComp = require('../dynamo/set-complimentary');

const NOW = Date.parse('2026-11-25T15:00:00Z');
const DAY = 86400e3;

const create = extra => parseArgs(['create', '--code', 'energie-nov26', '--label', 'Énergie Cardio Plateau',
  '--type', 'gym', '--days', '30', '--valid-until', '2027-01-31', ...extra]);

describe('create', () => {
  test('item complet, dates en heure de Montréal', () => {
    const item = buildCodeItem(create(['--max', '200', '--note', 'affiche accueil', '--valid-from', '2026-12-01']), NOW);
    expect(item).toEqual({
      code: 'ENERGIE-NOV26', label: 'Énergie Cardio Plateau', partnerType: 'gym', durationDays: 30,
      validFrom: '2026-12-01T05:00:00.000Z', validUntil: '2027-02-01T04:59:59.000Z',
      redemptionCount: 0, active: true, maxRedemptions: 200, note: 'affiche accueil',
      createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
    });
  });

  test('sans --max : illimité', () => {
    expect(buildCodeItem(create([]), NOW).maxRedemptions).toBeUndefined();
  });

  test.each([
    ['code invalide', ['create', '--code', 'a!', '--label', 'x', '--type', 'gym', '--days', '30', '--valid-until', '2027-01-31'], /--code/],
    ['type inconnu', ['create', '--code', 'ABC', '--label', 'x', '--type', 'bar', '--days', '30', '--valid-until', '2027-01-31'], /--type/],
    ['durée hors bornes', ['create', '--code', 'ABC', '--label', 'x', '--type', 'gym', '--days', '0', '--valid-until', '2027-01-31'], /--days/],
    ['fin dans le passé', ['create', '--code', 'ABC', '--label', 'x', '--type', 'gym', '--days', '30', '--valid-until', '2026-01-31'], /futur/],
    ['date impossible', ['create', '--code', 'ABC', '--label', 'x', '--type', 'gym', '--days', '30', '--valid-until', '2027-02-30'], /Date invalide/],
    ['sans libellé', ['create', '--code', 'ABC', '--type', 'gym', '--days', '30', '--valid-until', '2027-01-31'], /--label/],
  ])('%s', (_, argv, err) => {
    expect(() => buildCodeItem(parseArgs(argv), NOW)).toThrow(err);
  });

  test('« école » accepté', () => {
    expect(buildCodeItem(parseArgs(['create', '--code', 'ABC', '--label', 'x', '--type', 'École', '--days', '7', '--valid-until', '2027-01-31']), NOW).partnerType).toBe('ecole');
  });

  test('argument inconnu refusé', () => {
    expect(() => parseArgs(['list', '--foo'])).toThrow(/inconnu/);
  });
});

describe('codeStatus', () => {
  const c = buildCodeItem(create(['--max', '2']), NOW);
  test.each([
    ['actif', c, 'actif'],
    ['inactif', { ...c, active: false }, 'inactif'],
    ['complet', { ...c, redemptionCount: 2 }, 'complet'],
    ['expiré', { ...c, validUntil: '2026-11-01T00:00:00Z' }, 'expiré'],
    ['pas encore ouvert', { ...c, validFrom: '2026-12-01T05:00:00Z' }, 'pas encore ouvert'],
  ])('%s', (_, item, expected) => expect(codeStatus(item, NOW)).toBe(expected));
});

describe('computeStats', () => {
  const iso = ms => new Date(ms).toISOString();
  const users = [
    // Créé par /club, jamais connecté.
    { createdVia: 'club', acquisition: { redeemedAt: iso(NOW - 10 * DAY) }, complimentaryUntil: iso(NOW + 20 * DAY) },
    // Créé par /club, connecté, actif à J7 et cette semaine.
    { createdVia: 'club', firstLoginAt: iso(NOW - 9 * DAY), lastSeenAt: iso(NOW - DAY),
      acquisition: { redeemedAt: iso(NOW - 10 * DAY) }, complimentaryUntil: iso(NOW + 20 * DAY) },
    // Compte existant, abonné payant.
    { acquisition: { redeemedAt: iso(NOW - 40 * DAY) }, lastSeenAt: iso(NOW - 20 * DAY), complimentaryUntil: iso(NOW - 10 * DAY),
      abonnement: { status: 'active', expiresAt: iso(NOW + 300 * DAY), isTrial: false } },
    // Activé il y a 2 jours, en essai.
    { createdVia: 'club', firstLoginAt: iso(NOW - DAY), lastSeenAt: iso(NOW), acquisition: { redeemedAt: iso(NOW - 2 * DAY) },
      abonnement: { status: 'trial', expiresAt: iso(NOW + 5 * DAY), isTrial: true }, complimentaryUntil: iso(NOW + 28 * DAY) },
  ];

  test('entonnoir', () => {
    expect(computeStats(users, NOW)).toEqual({
      activations: 4, newAccounts: 3, existingAccounts: 1,
      connected: 3, neverConnected: 1, active7d: 2, activeJ7: 2, eligibleJ7: 3,
      complimentaryOngoing: 3, trial: 1, paying: 1,
    });
  });
});

describe('QR code', () => {
  test('URL de la page /club, code encodé', () => {
    expect(clubUrl('ENERGIE-NOV26')).toBe('https://pilotage.akambi.com/club?code=ENERGIE-NOV26');
  });

  test('PNG généré avec l\'URL en données', async () => {
    const url = clubUrl('ENERGIE-NOV26');
    // Petite image : l'encodage PNG de 1024 px prend ~40 s sous Jest (1,7 s
    // hors Jest). La signature PNG et les données encodées ne dépendent pas
    // de la taille ; le script de production garde 1024 px.
    const buf = await QRCode.toBuffer(url, { type: 'png', width: 128, margin: 4, errorCorrectionLevel: 'M' });
    expect(buf.subarray(1, 4).toString()).toBe('PNG');
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
    expect(qr.segments.map(s => Buffer.from(s.data).toString()).join('')).toBe(url);
  }, 60000);
});

describe('set-complimentary --until', () => {
  test('pose la fin de journée dans le fuseau de l\'utilisateur, sans toucher complimentary', () => {
    const plan = setComp.planUpdate({ timezone: 'Europe/Paris' }, { value: true, until: '2027-01-31', label: 'Club' }, 'NOW');
    expect(plan.ExpressionAttributeValues).toEqual({ ':u': '2027-01-31T22:59:59.000Z', ':now': 'NOW', ':l': 'Club' });
    expect(plan.UpdateExpression).not.toContain('complimentary =');
  });

  test('utilisateur permanent : ignoré', () => {
    expect(setComp.planUpdate({ complimentary: true }, { value: true, until: '2027-01-31' })).toEqual({ skip: 'permanent' });
  });

  test('date passée acceptée (simulation d\'expiration)', () => {
    expect(setComp.planUpdate({}, { value: true, until: '2026-11-01' }).ExpressionAttributeValues[':u']).toBe('2026-11-02T04:59:59.000Z');
  });

  test('--off retire aussi complimentaryUntil', () => {
    expect(setComp.planUpdate({ complimentaryUntil: 'x' }, { value: false }).UpdateExpression)
      .toContain('REMOVE complimentary, complimentaryUntil, complimentaryLabel');
    expect(setComp.planUpdate({}, { value: false })).toBeNull();
  });

  test('--on sans --until : inchangé', () => {
    expect(setComp.planUpdate({}, { value: true }, 'NOW').UpdateExpression).toBe('SET complimentary = :t, complimentaryUpdatedAt = :now');
  });

  test('--until mal formé refusé', () => {
    expect(() => setComp.parseArgs(['--on', '--until', '31/01/2027'])).toThrow(/AAAA-MM-JJ/);
  });
});
