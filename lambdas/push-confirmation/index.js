'use strict';

/**
 * discipline-push-confirmation
 *
 * Two entry points in one Lambda, dispatched by invocation shape:
 *
 * 1. Scheduled (EventBridge `rate(15 minutes)`, no HTTP context): for each
 *    user whose local time matches their personal heureNotifConfirmation
 *    setting (default 18:00), sends the end-of-day reminder — by SMS (via
 *    sms-sender-handler.js) if phoneNumber is set, otherwise by Expo push to
 *    every registered device.
 *    RITUEL_ENABLED=true (1.3+) : « Ton rituel de fin de journée », ouvre
 *    l'écran /rituel (push data.screen, ou lien universel dans le SMS), envoyé
 *    même sans priorité du jour. Sinon : ancienne confirmation (« as-tu fait
 *    tes 3 priorités ? », lien /confirm?token=…), pour les apps < 1.3.
 *
 * 2. HTTP (Lambda Function URL, e.g. behind pilotage.akambi.com/confirm):
 *    GET  /confirm?token=xxx  -> serves a small HTML page with the day's
 *                                3 priorities and Done/Not-yet buttons.
 *    POST /confirm            -> body { token, complete } records the answer.
 *
 * ⚠️ Function URL events have no reliable event.pathParameters/event.httpMethod —
 * use event.requestContext?.http?.method and parse event.rawPath manually.
 */

const crypto = require('crypto');
const { DynamoDBClient }                                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand, PutCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { sendExpoPush }                                                = require('./expo-push');
const { isPremium, logSkipNonPremium } = require('./premium');
const { envoyerSMS }                                                  = require('./sms-sender-handler');
const { messagesFor, handleTickets, tokensOf }                        = require('./push-tokens');
const i18n                                                            = require('./i18n');

const REGION              = process.env.DYNAMODB_REGION    || 'us-east-1';
const TABLE_USERS         = process.env.TABLE_USERS        || 'discipline_users';
const TABLE_SIGNAUX       = process.env.TABLE_SIGNAUX       || 'discipline_signaux_soir';
const TABLE_CONFIRM_TOKENS = process.env.TABLE_CONFIRM_TOKENS || 'discipline_confirm_tokens';
const CONFIRM_BASE_URL    = process.env.CONFIRM_BASE_URL   || 'https://pilotage.akambi.com/confirm';
const RITUEL_URL          = process.env.RITUEL_URL         || 'https://pilotage.akambi.com/rituel';

// Textes du rituel (et, le jour de revue — discipline_users.jourRevue,
// dimanche par défaut — de la revue de la semaine) dans la langue de
// l'utilisateur (1.6.0, voir i18n.js).
function rituelUrl(lang) {
  return `${RITUEL_URL}?src=sms${lang === 'en' ? '&lang=en' : ''}`;
}
function rituelTexts(lang, revue) {
  const k = revue ? 'review' : 'ritual';
  return {
    title: i18n.t(lang, `push.${k}.title`),
    body:  i18n.t(lang, `push.${k}.body`),
    sms:   i18n.t(lang, `sms.${k}`, { url: rituelUrl(lang) }),
  };
}
const RITUEL_JOURNAL_JOURS = 14;

function isJourRevue(user, localDate) {
  const jour = Number.isInteger(user.jourRevue) ? user.jourRevue : 0;
  return new Date(`${localDate}T12:00:00Z`).getUTCDay() === jour;
}

// Journal du rituel (lu par discipline-goal-drift) : « propose » à l'envoi,
// « termine » écrit par l'API à la fin du rituel. 14 jours conservés.
function nextRituelJournal(user, localDate) {
  const journal = { ...(user.rituelJournal || {}) };
  if (journal[localDate] !== 'termine') journal[localDate] = 'propose';
  const limite = new Date(Date.parse(`${localDate}T12:00:00Z`) - RITUEL_JOURNAL_JOURS * 86400e3).toISOString().slice(0, 10);
  for (const d of Object.keys(journal)) if (d < limite) delete journal[d];
  return journal;
}

function rituelEnabled() {
  return process.env.RITUEL_ENABLED === 'true';
}

const DEFAULT_HEURE_NOTIF_CONFIRMATION = '18:00';
const WINDOW_TOLERANCE_MINUTES         = 7; // matches half of the rate(15 minutes) EventBridge cadence
const TOKEN_TTL_SECONDS                = 24 * 3600;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const CORS_HEADERS_JSON = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const CORS_HEADERS_HTML = {
  ...CORS_HEADERS_JSON,
  'Content-Type': 'text/html; charset=utf-8',
};

function respondJson(statusCode, body) {
  return { statusCode, headers: CORS_HEADERS_JSON, body: JSON.stringify(body) };
}

function respondHtml(statusCode, html) {
  return { statusCode, headers: CORS_HEADERS_HTML, body: html };
}

// ─── Fenêtre horaire par utilisateur ────────────────────────────────────────────

function getLocalHHMM(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false });
    return formatter.format(new Date()); // "HH:mm"
  } catch {
    return null;
  }
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function isWithinWindow(nowHHMM, targetHHMM, toleranceMinutes = WINDOW_TOLERANCE_MINUTES) {
  if (!nowHHMM || !targetHHMM) return false;
  const diff = Math.abs(toMinutes(nowHHMM) - toMinutes(targetHHMM));
  return Math.min(diff, 1440 - diff) <= toleranceMinutes;
}

function getLocalDateString(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// ─── Scheduled: envoi SMS ou push de confirmation ───────────────────────────────

async function handleScheduled() {
  const usersRes = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'actif = :true AND (attribute_exists(expoPushToken) OR attribute_exists(phoneNumber))',
    ExpressionAttributeValues: { ':true': true },
  }));

  // Rappel de confirmation (push ou SMS) réservé au premium.
  const allUsers = usersRes.Items || [];
  const users    = allUsers.filter(u => isPremium(u));
  logSkipNonPremium('discipline-push-confirmation', allUsers.length - users.length);
  const pushMessages = [];
  let smsSent = 0;

  for (const user of users) {
    const tz = user.timezone || 'America/Montreal';
    const heureNotifConfirmation = user.heureNotifConfirmation || DEFAULT_HEURE_NOTIF_CONFIRMATION;

    if (user.notifConfirmationActive === false) continue;
    if (!isWithinWindow(getLocalHHMM(tz), heureNotifConfirmation)) continue;

    const localDate = getLocalDateString(tz);
    if (user.confirmationPushDate === localDate) continue; // already sent today

    let channel;
    if (rituelEnabled()) {
      channel = await sendRituel(user, pushMessages, isJourRevue(user, localDate));
    } else {
      channel = await sendConfirmation(user, localDate, pushMessages);
    }
    if (!channel) continue;
    if (channel === 'sms') smsSent++;

    if (rituelEnabled()) {
      console.log(JSON.stringify({
        type: 'analytics', event: 'ritual_notification_sent', userId: user.userId,
        ts: new Date().toISOString(), origin: 'server', channel, heure: heureNotifConfirmation,
        ...(channel === 'push' ? { platforms: [...new Set(tokensOf(user).map(t => t.platform))] } : {}),
      }));
    }

    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId: user.userId },
      UpdateExpression: rituelEnabled() ? 'SET confirmationPushDate = :d, rituelJournal = :j' : 'SET confirmationPushDate = :d',
      ExpressionAttributeValues: { ':d': localDate, ...(rituelEnabled() ? { ':j': nextRituelJournal(user, localDate) } : {}) },
    }));
  }

  if (pushMessages.length > 0) {
    const results = await sendExpoPush(pushMessages);
    console.log(`Sent ${pushMessages.length} confirmation push(es)`, results);
    await handleTickets(ddb, TABLE_USERS, 'discipline-push-confirmation', pushMessages, results);
  }
  console.log(`Sent ${smsSent} confirmation SMS`);

  return { sentPush: pushMessages.length, sentSms: smsSent };
}

// Rituel (1.3+) : envoyé même sans priorité du jour (le rituel sert aussi à
// capturer et à préparer demain). Renvoie le canal utilisé, ou null.
async function sendRituel(user, pushMessages, revue = false) {
  const texts = rituelTexts(i18n.userLanguage(user), revue);
  if (user.phoneNumber) {
    try {
      await envoyerSMS(user.phoneNumber, texts.sms);
      return 'sms';
    } catch (e) {
      console.error(`Erreur envoi SMS rituel pour ${user.userId}:`, e);
      return null;
    }
  }
  const msgs = messagesFor(user, {
    title: texts.title,
    body:  texts.body,
    data:  { screen: 'rituel', source: 'notification' },
  });
  if (msgs.length === 0) return null;
  pushMessages.push(...msgs);
  return 'push';
}

// Ancienne confirmation (apps < 1.3), inchangée hormis le multi-appareils.
async function sendConfirmation(user, localDate, pushMessages) {
  const lang = i18n.userLanguage(user);
  const sigRes = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId: user.userId, date: localDate },
  }));
  const signaux = sigRes.Item?.signaux || [];
  if (signaux.length === 0) return null; // nothing to confirm

  const token = crypto.randomBytes(16).toString('hex');
  const ttl   = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  await ddb.send(new PutCommand({
    TableName: TABLE_CONFIRM_TOKENS,
    Item: { token, userId: user.userId, date: localDate, ttl },
  }));

  if (user.phoneNumber) {
    const url = `${CONFIRM_BASE_URL}?token=${token}`;
    const message = i18n.t(lang, 'sms.confirm', { url });
    try {
      await envoyerSMS(user.phoneNumber, message);
      return 'sms';
    } catch (e) {
      console.error(`Erreur envoi SMS confirmation pour ${user.userId}:`, e);
      return null;
    }
  }
  const msgs = messagesFor(user, {
    title: i18n.t(lang, 'push.confirm.title'),
    body:  i18n.t(lang, 'push.confirm.body'),
    data:  { screen: 'confirmation', token },
  });
  if (msgs.length === 0) return null;
  pushMessages.push(...msgs);
  return 'push';
}

// ─── HTTP: page de confirmation + endpoint de soumission ────────────────────────

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderPage({ title, body, lang = 'fr' }) {
  return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'fr'}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${i18n.t(lang, 'confirm.pageTitle')}</title>
<style>
  body { background:#1a1a2e; color:#fff; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; margin:0; padding:24px; }
  .card { background:#16213e; border:1px solid #2d2d4e; border-radius:16px; padding:20px; margin-bottom:14px; }
  h1 { font-size:22px; margin:0 0 16px; }
  .content { font-size:17px; line-height:1.5; margin-bottom:6px; }
  .raison { color:#888; font-size:13px; font-style:italic; }
  .actions { display:flex; gap:12px; margin-top:20px; }
  button { flex:1; border:none; border-radius:12px; padding:16px; font-size:16px; font-weight:700; cursor:pointer; }
  .btn-done { background:#4ade80; color:#0f2c1f; }
  .btn-not-yet { background:#2d2d4e; color:#fff; }
  .message { text-align:center; font-size:18px; margin-top:40px; }
</style>
</head>
<body>
<h1>${title}</h1>
${body}
</body>
</html>`;
}

// Sans token valide, la langue vient de ?lang= (sinon français).
async function handleConfirmGet(token, qsLang = null) {
  let lang = i18n.normalizeLanguage(qsLang) || 'fr';
  const page = (title, body) => renderPage({ title, body, lang });
  if (!token) {
    return respondHtml(400, page(i18n.t(lang, 'confirm.invalidTitle'), `<p class="message">${i18n.t(lang, 'confirm.invalidBody')}</p>`));
  }

  const tokenRes = await ddb.send(new GetCommand({ TableName: TABLE_CONFIRM_TOKENS, Key: { token } }));
  if (!tokenRes.Item) {
    return respondHtml(404, page(i18n.t(lang, 'confirm.expiredTitle'), `<p class="message">${i18n.t(lang, 'confirm.expiredBody')}</p>`));
  }

  const { userId, date } = tokenRes.Item;
  const userRes = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  lang = i18n.userLanguage(userRes.Item);
  const sigRes = await ddb.send(new GetCommand({ TableName: TABLE_SIGNAUX, Key: { userId, date } }));
  const signaux = sigRes.Item?.signaux || [];

  const cards = signaux.slice(0, 3).map((s, i) => `
    <div class="card">
      <div class="content">${i + 1}. ${escapeHtml(s.content)}</div>
      ${s.raison ? `<div class="raison">${escapeHtml(s.raison)}</div>` : ''}
    </div>
  `).join('');

  const body = `
    ${cards}
    <div class="actions">
      <button class="btn-not-yet" onclick="submitConfirm(false)">${i18n.t(lang, 'confirm.notYet')}</button>
      <button class="btn-done" onclick="submitConfirm(true)">${i18n.t(lang, 'confirm.done')}</button>
    </div>
    <div id="result"></div>
    <script>
      async function submitConfirm(complete) {
        document.querySelectorAll('button').forEach(b => b.disabled = true);
        try {
          const res = await fetch(window.location.pathname, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: ${JSON.stringify(token)}, complete }),
          });
          if (!res.ok) throw new Error('Erreur');
          document.querySelector('.actions').style.display = 'none';
          document.getElementById('result').innerHTML =
            '<p class="message">' + (complete ? ${JSON.stringify(i18n.t(lang, 'confirm.thanksDone'))} : ${JSON.stringify(i18n.t(lang, 'confirm.thanksNotYet'))}) + '</p>';
        } catch (e) {
          document.getElementById('result').innerHTML = '<p class="message">' + ${JSON.stringify(i18n.t(lang, 'confirm.networkError'))} + '</p>';
          document.querySelectorAll('button').forEach(b => b.disabled = false);
        }
      }
    </script>
  `;

  return respondHtml(200, page(i18n.t(lang, 'confirm.question'), body));
}

async function handleConfirmPost(event) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respondJson(400, { error: 'Corps JSON invalide' });
  }

  const { token, complete } = body;
  if (!token || typeof complete !== 'boolean') {
    return respondJson(400, { error: 'token et complete (booléen) requis' });
  }

  const tokenRes = await ddb.send(new GetCommand({ TableName: TABLE_CONFIRM_TOKENS, Key: { token } }));
  if (!tokenRes.Item) {
    return respondJson(404, { error: 'Lien expiré ou invalide' });
  }

  const { userId, date } = tokenRes.Item;

  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date },
    UpdateExpression: 'SET confirmationRecue = :c, confirmationDate = :d',
    ExpressionAttributeValues: { ':c': complete, ':d': new Date().toISOString() },
  }));

  // One-time use: expire the token immediately (DynamoDB TTL cleans it up later)
  await ddb.send(new PutCommand({
    TableName: TABLE_CONFIRM_TOKENS,
    Item: { ...tokenRes.Item, ttl: 0 },
  }));

  return respondJson(200, { success: true });
}

// ─── Router ───────────────────────────────────────────────────────────────────

exports.handler = async (event = {}) => {
  const method = event.requestContext?.http?.method || event.httpMethod;

  // No HTTP context => EventBridge scheduled invocation
  if (!method) {
    return handleScheduled();
  }

  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS_JSON, body: '' };
  }

  const path = event.rawPath || event.path || '';
  const qs   = event.queryStringParameters || {};

  if (method === 'GET' && path.endsWith('/confirm')) {
    return handleConfirmGet(qs.token, qs.lang);
  }
  if (method === 'POST' && path.endsWith('/confirm')) {
    return handleConfirmPost(event);
  }

  return respondJson(404, { error: 'Route non trouvée' });
};
