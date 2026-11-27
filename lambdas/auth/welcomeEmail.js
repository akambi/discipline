'use strict';

// Emails envoyés depuis la page /club (codes partenaires) : bienvenue après
// activation, ou « déjà actif » (la date de fin n'est jamais affichée sur la
// page, seulement envoyée à l'adresse elle-même).
// Liens d'installation : install-links.json, surchargeable sans redéployer
// par la variable INSTALL_LINKS_JSON (même forme, fusion par plateforme).
// Aucun prix ni lien d'achat.

const DEFAULT_LINKS = require('./install-links.json');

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
function installSteps(links) {
  const ios = links.ios.mode === 'store' && links.ios.store
    ? [{ text: "Installe RedSignal depuis l'App Store", url: links.ios.store }]
    : [
        { text: 'Installe TestFlight', url: links.ios.testflightApp },
        { text: 'Ouvre ce lien pour rejoindre le test RedSignal', url: links.ios.join },
      ];
  const android = links.android.mode === 'store' && links.android.store
    ? [{ text: 'Installe RedSignal depuis Google Play', url: links.android.store }]
    : [
        { text: 'Rejoins le groupe des testeurs', url: links.android.group },
        { text: 'Accepte le test', url: links.android.optIn },
        { text: 'Installe RedSignal depuis Google Play', url: links.android.store },
      ];
  return { ios, android };
}

function stepsHtml(steps) {
  return '<ol>' + steps.map(s => `<li>${esc(s.text)} : <a href="${esc(s.url)}">${esc(s.url)}</a></li>`).join('') + '</ol>';
}

function stepsText(steps) {
  return steps.map((s, i) => `${i + 1}. ${s.text} : ${s.url}`).join('\n');
}

function installBlock(email, links) {
  const steps = installSteps(links);
  return {
    html: `
      <p><strong>Sur iPhone</strong></p>${stepsHtml(steps.ios)}
      <p><strong>Sur Android</strong></p>${stepsHtml(steps.android)}
      <p>Connecte-toi dans l'app avec cette adresse email : <strong>${esc(email)}</strong>.</p>
      <p><a href="${esc(links.site)}">${esc(links.site)}</a></p>`,
    text: `Sur iPhone\n${stepsText(steps.ios)}\n\nSur Android\n${stepsText(steps.android)}\n\n`
      + `Connecte-toi dans l'app avec cette adresse email : ${email}.\n\n${links.site}`,
  };
}

/** Email de bienvenue après activation d'un code. untilLabel : « JJ/MM/AAAA ». */
function welcomeEmail({ email, label, untilLabel }) {
  const links = installLinks();
  const block = installBlock(email, links);
  const intro = `Ton accès RedSignal Premium, offert par ${label}, est activé jusqu'au ${untilLabel}.`;
  return {
    subject: 'Ton accès RedSignal est activé',
    html: `<p>Bonjour,</p><p>${esc(intro)}</p>${block.html}`,
    text: `Bonjour,\n\n${intro}\n\n${block.text}`,
  };
}

/**
 * Email envoyé quand l'adresse a déjà un accès (ou a déjà utilisé un code).
 * detail : phrase décrivant l'état (déjà calculée par l'appelant).
 */
function alreadyActiveEmail({ email, detail }) {
  const links = installLinks();
  const block = installBlock(email, links);
  return {
    subject: 'Ton accès RedSignal',
    html: `<p>Bonjour,</p><p>Quelqu'un (probablement toi) a essayé d'activer un code partenaire RedSignal avec cette adresse.</p>`
      + `<p>${esc(detail)}</p>${block.html}`,
    text: `Bonjour,\n\nQuelqu'un (probablement toi) a essayé d'activer un code partenaire RedSignal avec cette adresse.\n\n${detail}\n\n${block.text}`,
  };
}

module.exports = { installLinks, installSteps, welcomeEmail, alreadyActiveEmail };
