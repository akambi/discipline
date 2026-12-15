'use strict';

// Emails envoyés depuis la page /club (codes partenaires) : bienvenue après
// activation, ou « déjà actif » (la date de fin n'est jamais affichée sur la
// page, seulement envoyée à l'adresse elle-même).
// Liens d'installation : install-links.json, surchargeable sans redéployer
// par la variable INSTALL_LINKS_JSON (même forme, fusion par plateforme).
// Aucun prix ni lien d'achat.

const DEFAULT_LINKS = require('./install-links.json');
const { t } = require('./i18n');

function installLinks() {
  let override = {};
  try { override = JSON.parse(process.env.INSTALL_LINKS_JSON || '{}') || {}; } catch { override = {}; }
  return {
    ios:     { ...DEFAULT_LINKS.ios,     ...(override.ios || {}) },
    android: { ...DEFAULT_LINKS.android, ...(override.android || {}) },
    site:    override.site || DEFAULT_LINKS.site,
  };
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Étapes d'installation par plateforme : [{ text, url }].
function installSteps(links, lang = 'fr') {
  const ios = links.ios.mode === 'store' && links.ios.store
    ? [{ text: t(lang, 'email.install.appStore'), url: links.ios.store }]
    : [
        { text: t(lang, 'email.install.testflight'), url: links.ios.testflightApp },
        { text: t(lang, 'email.install.join'), url: links.ios.join },
      ];
  const android = links.android.mode === 'store' && links.android.store
    ? [{ text: t(lang, 'email.install.play'), url: links.android.store }]
    : [
        { text: t(lang, 'email.install.group'), url: links.android.group },
        { text: t(lang, 'email.install.optIn'), url: links.android.optIn },
        { text: t(lang, 'email.install.play'), url: links.android.store },
      ];
  return { ios, android };
}

// Séparateur avant les deux-points : espace insécable en français seulement.
function colon(lang) {
  return lang === 'en' ? ':' : ' :';
}

function stepsHtml(steps, lang) {
  return '<ol>' + steps.map(s => `<li>${esc(s.text)}${colon(lang)} <a href="${esc(s.url)}">${esc(s.url)}</a></li>`).join('') + '</ol>';
}

function stepsText(steps, lang) {
  return steps.map((s, i) => `${i + 1}. ${s.text}${colon(lang)} ${s.url}`).join('\n');
}

function installBlock(email, links, lang = 'fr') {
  const steps = installSteps(links, lang);
  const iphone  = t(lang, 'email.install.iphone');
  const android = t(lang, 'email.install.android');
  const [before, after] = t(lang, 'email.install.signIn').split('{email}');
  return {
    html: `
      <p><strong>${iphone}</strong></p>${stepsHtml(steps.ios, lang)}
      <p><strong>${android}</strong></p>${stepsHtml(steps.android, lang)}
      <p>${before}<strong>${esc(email)}</strong>${after ?? ''}</p>
      <p><a href="${esc(links.site)}">${esc(links.site)}</a></p>`,
    text: `${iphone}\n${stepsText(steps.ios, lang)}\n\n${android}\n${stepsText(steps.android, lang)}\n\n`
      + `${t(lang, 'email.install.signIn', { email })}\n\n${links.site}`,
  };
}

/** Email de bienvenue après activation d'un code. untilLabel : « JJ/MM/AAAA ». */
function welcomeEmail({ email, label, untilLabel, lang = 'fr' }) {
  const links = installLinks();
  const block = installBlock(email, links, lang);
  const hello = t(lang, 'email.magic.hello');
  const intro = t(lang, 'email.welcome.intro', { label, date: untilLabel });
  return {
    subject: t(lang, 'email.welcome.subject'),
    html: `<p>${hello}</p><p>${esc(intro)}</p>${block.html}`,
    text: `${hello}\n\n${intro}\n\n${block.text}`,
  };
}

/**
 * Email envoyé quand l'adresse a déjà un accès (ou a déjà utilisé un code).
 * detail : phrase décrivant l'état (déjà calculée par l'appelant).
 */
function alreadyActiveEmail({ email, detail, lang = 'fr' }) {
  const links = installLinks();
  const block = installBlock(email, links, lang);
  const hello = t(lang, 'email.magic.hello');
  const intro = t(lang, 'email.already.intro');
  return {
    subject: t(lang, 'email.already.subject'),
    html: `<p>${hello}</p><p>${esc(intro)}</p>`
      + `<p>${esc(detail)}</p>${block.html}`,
    text: `${hello}\n\n${intro}\n\n${detail}\n\n${block.text}`,
  };
}

module.exports = { installLinks, installSteps, welcomeEmail, alreadyActiveEmail };
