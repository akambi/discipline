'use strict';

// 1.6.0 — français / anglais (docs/SPEC-i18n.md) : traductions complètes,
// copies partagées identiques entre Lambdas, textes serveur par langue.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ─── Mobile : ressources fr / en ─────────────────────────────────────────────

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
const vars = s => [...String(s).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]).sort();
const LOCALES = path.join(ROOT, 'mobile/i18n/locales');

describe('mobile : ressources fr / en', () => {
  const namespaces = fs.readdirSync(path.join(LOCALES, 'fr')).filter(f => f.endsWith('.json')).sort();

  test('mêmes namespaces dans les deux langues', () => {
    expect(fs.readdirSync(path.join(LOCALES, 'en')).filter(f => f.endsWith('.json')).sort()).toEqual(namespaces);
    expect(namespaces.length).toBeGreaterThan(10);
  });

  test.each(namespaces)('%s : mêmes clés, mêmes variables, aucune valeur vide', ns => {
    const fr = flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, 'fr', ns), 'utf8')));
    const en = flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, 'en', ns), 'utf8')));
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
    for (const k of Object.keys(fr)) {
      expect({ k, vars: vars(en[k]) }).toEqual({ k, vars: vars(fr[k]) });
      expect(String(fr[k]).trim()).not.toBe('');
      expect(String(en[k]).trim()).not.toBe('');
    }
  });

  test('pluriels : _one et _other toujours ensemble', () => {
    for (const ns of namespaces) {
      for (const lang of ['fr', 'en']) {
        const keys = Object.keys(flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, lang, ns), 'utf8'))));
        for (const k of keys.filter(k => k.endsWith('_one'))) expect(keys).toContain(k.replace(/_one$/, '_other'));
      }
    }
  });

  test('chaque namespace est importé dans resources.ts', () => {
    const src = read('mobile/i18n/resources.ts');
    for (const ns of namespaces) {
      const name = ns.replace('.json', '');
      expect(src).toContain(`./locales/fr/${name}.json`);
      expect(src).toContain(`./locales/en/${name}.json`);
    }
  });

  test('textes natifs iOS / Android : mêmes clés', () => {
    const fr = JSON.parse(read('mobile/locales/fr.json'));
    const en = JSON.parse(read('mobile/locales/en.json'));
    expect(Object.keys(flatten(en)).sort()).toEqual(Object.keys(flatten(fr)).sort());
  });

  test('app.json : expo-localization, locales, expo-updates, version 1.6.0', () => {
    const { expo } = JSON.parse(read('mobile/app.json'));
    expect(expo.version).toBe('1.6.0');
    expect(expo.runtimeVersion).toEqual({ policy: 'appVersion' });
    expect(expo.updates.url).toMatch(/^https:\/\/u\.expo\.dev\//);
    expect(expo.locales).toEqual({ fr: './locales/fr.json', en: './locales/en.json' });
    expect(expo.plugins).toContainEqual(['expo-localization', expect.objectContaining({ supportedLocales: ['fr', 'en'] })]);
  });
});

// ─── Lambdas : module partagé ────────────────────────────────────────────────

const I18N_COPIES = ['api', 'auth', 'capture', 'pilotage-soir', 'push-morning', 'push-evening', 'push-reminder', 'push-confirmation'];

describe('lambdas : copies identiques', () => {
  test.each(I18N_COPIES.slice(1))('lambdas/%s/i18n.js = lambdas/api/i18n.js', dir => {
    expect(read(`lambdas/${dir}/i18n.js`)).toBe(read('lambdas/api/i18n.js'));
  });
  test.each(['capture', 'pilotage-soir'])('lambdas/%s/goalContext.js = lambdas/api/goalContext.js', dir => {
    expect(read(`lambdas/${dir}/goalContext.js`)).toBe(read('lambdas/api/goalContext.js'));
  });
});

const i18n = require('../lambdas/api/i18n');

describe('lambdas : i18n.js', () => {
  test('MESSAGES : mêmes clés et mêmes variables en fr et en', () => {
    const v = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
    expect(Object.keys(i18n.MESSAGES.en).sort()).toEqual(Object.keys(i18n.MESSAGES.fr).sort());
    for (const k of Object.keys(i18n.MESSAGES.fr)) {
      expect({ k, vars: v(i18n.MESSAGES.en[k]) }).toEqual({ k, vars: v(i18n.MESSAGES.fr[k]) });
    }
  });

  test('langue : compte sans langue (avant 1.6.0) → fr ; valeurs inconnues → fr', () => {
    expect(i18n.userLanguage({})).toBe('fr');
    expect(i18n.userLanguage(null)).toBe('fr');
    expect(i18n.userLanguage({ language: 'en' })).toBe('en');
    expect(i18n.userLanguage({ language: 'de' })).toBe('fr');
    expect(i18n.normalizeLanguage('EN-ca')).toBe('en');
    expect(i18n.normalizeLanguage('es')).toBeNull();
  });

  test('Accept-Language : en-CA → en, fr-CA → fr, absent → null (texte français inchangé)', () => {
    expect(i18n.headerLanguage({ 'accept-language': 'en-CA,en;q=0.9' })).toBe('en');
    expect(i18n.headerLanguage({ 'Accept-Language': 'en' })).toBe('en');
    expect(i18n.headerLanguage({ 'accept-language': 'fr-CA' })).toBe('fr');
    expect(i18n.headerLanguage({})).toBeNull();
    expect(i18n.headerLanguage(undefined)).toBeNull();
    expect(i18n.pickLanguage(undefined, i18n.headerLanguage({}))).toBe('fr');
  });

  test('t : interpolation, repli sur le français puis sur la clé', () => {
    expect(i18n.t('en', 'push.morning.title')).not.toBe(i18n.t('fr', 'push.morning.title'));
    expect(i18n.t('de', 'push.morning.title')).toBe(i18n.t('fr', 'push.morning.title'));
    expect(i18n.t('en', 'sms.ritual', { url: 'https://x.y' })).toContain('https://x.y');
    expect(i18n.t('en', 'cle.inconnue')).toBe('cle.inconnue');
  });

  test('erreurs API : traduites en anglais, inchangées en français', () => {
    expect(i18n.translateError('en', 'Tâche introuvable')).toBe('Task not found.');
    expect(i18n.translateError('fr', 'Tâche introuvable')).toBe('Tâche introuvable');
    expect(i18n.translateError('en', 'Max 2 réalisations actives')).toBe('You can have up to 2 active goals.');
    expect(i18n.translateError('en', 'Message inconnu')).toBe('Message inconnu');
  });

  test('dates : 11/01 en français, Jan 11 en anglais', () => {
    const iso = '2027-01-11T15:00:00Z';
    expect(i18n.formatShortDate('fr', iso, 'America/Montreal')).toBe('11/01');
    expect(i18n.formatShortDate('en', iso, 'America/Montreal')).toBe('Jan 11');
    expect(i18n.formatShortDate('en', iso, 'America/Montreal', true)).toBe('Jan 11, 2027');
  });

  test('prompts : rien d\'ajouté en français, consigne de langue en anglais', () => {
    expect(i18n.promptLanguageBlock('fr')).toBe('');
    expect(i18n.promptLanguageBlock(null)).toBe('');
    expect(i18n.promptLanguageBlock('en')).toMatch(/anglais/);
  });
});

describe('lambdas : textes par langue', () => {
  test('goalContext : bloc de contexte inchangé en français, consigne ajoutée en anglais', () => {
    const { contexteLocal, contexteBlock } = require('../lambdas/api/goalContext');
    const now = new Date('2027-01-11T15:00:00Z');
    const fr = contexteBlock(contexteLocal('America/Montreal', now));
    const frExplicit = contexteBlock(contexteLocal('America/Montreal', now, 'fr'));
    const en = contexteBlock(contexteLocal('America/Montreal', now, 'en'));
    expect(frExplicit).toBe(fr);
    expect(fr).not.toMatch(/anglais/);
    expect(en.startsWith(fr)).toBe(true);
    expect(en).toMatch(/anglais/);
  });

  test('question du signal de midi : en anglais pour un compte anglais', () => {
    const { questionRules } = require('../lambdas/pilotage-soir/computeSignaux');
    expect(questionRules('en')).toMatch(/Did you/);
    expect(questionRules('fr')).toMatch(/As-tu/);
    expect(questionRules(undefined)).toBe(questionRules('fr'));
  });

  test('avis de fin d\'accès offert : anglais, date « Jan 11 »', () => {
    const { noticeMessage } = require('../lambdas/push-morning/complimentaryNotices');
    const user = { language: 'en', timezone: 'America/Montreal', complimentaryUntil: '2027-01-11T23:00:00Z' };
    const m = noticeMessage(user, { kind: 'j3' }, {});
    expect(m.title).toBe(i18n.t('en', 'notice.title'));
    expect(m.body).toContain('Jan 11');
    expect(m.body).not.toMatch(/Ton|ton accès/);
  });

  test('emails d\'accès offert : anglais pour lang en, français par défaut', () => {
    const { welcomeEmail, alreadyActiveEmail } = require('../lambdas/auth/welcomeEmail');
    const fr = welcomeEmail({ email: 'a@b.co', label: 'Club', untilLabel: '11/01' });
    const en = welcomeEmail({ email: 'a@b.co', label: 'Club', untilLabel: 'Jan 11', lang: 'en' });
    expect(JSON.stringify(fr)).toMatch(/[Tt]on accès|Installe|activé/);
    expect(JSON.stringify(en)).not.toMatch(/[Tt]on accès|Installe/);
    expect(JSON.stringify(en)).toMatch(/Jan 11/);
    const already = alreadyActiveEmail({ email: 'a@b.co', detail: 'x', lang: 'en' });
    expect(JSON.stringify(already)).not.toMatch(/[Tt]on compte/);
  });
});
