'use strict';

/**
 * push-evening-announce
 * EventBridge: every 15 minutes
 * For each user whose local time matches their personal heureNotifSoir
 * setting (default 21:00): invokes discipline-pilotage-soir synchronously
 * (so tomorrow's signaux are computed at the user's own local evening,
 * instead of a single fixed Toronto-time EventBridge schedule for everyone),
 * then sends a push announcing the 3 priorities for tomorrow.
 * Tap opens the app on the Priorities screen.
 */

const { DynamoDBClient }                               = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand }                  = require('@aws-sdk/client-lambda');

const REGION           = process.env.DYNAMODB_REGION  || 'us-east-1';
const TABLE_USERS      = process.env.TABLE_USERS      || 'discipline_users';
const TABLE_SIGNAUX    = process.env.TABLE_SIGNAUX    || 'discipline_signaux_soir';
const SOIR_LAMBDA_NAME = process.env.SOIR_LAMBDA_NAME  || 'discipline-pilotage-soir';

const DEFAULT_HEURE_NOTIF_SOIR = '21:00';
const WINDOW_TOLERANCE_MINUTES = 7; // matches half of the rate(15 minutes) EventBridge cadence
const MAX_LINE_LENGTH          = 60;
const MAX_BODY_LENGTH          = 178; // safe margin for lock-screen push previews

const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const lambda = new LambdaClient({ region: REGION });

// Reuse expo-push helper (same code — could be a shared layer in production)
const { t, userLanguage } = require('./i18n');
const { sendExpoPush } = require('./expo-push');
const { isPremium, logSkipNonPremium } = require('./premium');
const { messagesFor, handleTickets, hasPushToken } = require('./push-tokens');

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

// True when `nowHHMM` falls within `toleranceMinutes` of `targetHHMM`, wrapping around midnight.
function isWithinWindow(nowHHMM, targetHHMM, toleranceMinutes = WINDOW_TOLERANCE_MINUTES) {
  if (!nowHHMM || !targetHHMM) return false;
  const diff = Math.abs(toMinutes(nowHHMM) - toMinutes(targetHHMM));
  return Math.min(diff, 1440 - diff) <= toleranceMinutes;
}

function getLocalDateString(timezone, dayOffset = 0) {
  const target = new Date(Date.now() + dayOffset * 86400 * 1000);
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(target);
  } catch {
    return target.toISOString().slice(0, 10);
  }
}

function truncate(str, maxLength) {
  return str.length > maxLength ? `${str.slice(0, maxLength - 1)}…` : str;
}

function formatSignauxSummary(signaux) {
  const summary = signaux
    .slice(0, 3)
    .map((s, i) => `${i + 1}. ${truncate(s.content, MAX_LINE_LENGTH)}`)
    .join('\n');
  return truncate(summary, MAX_BODY_LENGTH);
}

// Invokes discipline-pilotage-soir synchronously for a single user (same pattern as
// handleRecalculate in discipline-api) so tomorrow's signaux are ready before the push goes out.
async function computeSignauxPourDemain(userId) {
  const res = await lambda.send(new InvokeCommand({
    FunctionName:   SOIR_LAMBDA_NAME,
    InvocationType: 'RequestResponse',
    Payload:        Buffer.from(JSON.stringify({ userId })),
  }));

  if (res.FunctionError) {
    console.error(`discipline-pilotage-soir a échoué pour ${userId}:`, Buffer.from(res.Payload).toString());
    return [];
  }

  let result;
  try { result = JSON.parse(Buffer.from(res.Payload).toString()); } catch { result = {}; }
  return result.signaux || [];
}

// Priorités déjà calculées par le rituel de fin de journée : réutilisées si
// aucune tâche n'a changé depuis (capture, PATCH/DELETE /tasks mettent à jour
// user.tasksUpdatedAt). Évite un second appel IA et 3 priorités différentes de
// celles que l'utilisateur vient de voir dans le rituel.
async function signauxRituelReutilisables(user, tz) {
  const res  = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId: user.userId, date: getLocalDateString(tz, 1) },
  }));
  const item = res?.Item;
  if (item?.source !== 'rituel' || !item.signaux?.length || !item.createdAt) return null;
  if (user.tasksUpdatedAt && user.tasksUpdatedAt >= item.createdAt) return null;
  return item.signaux;
}

exports.handler = async () => {
  const usersRes = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'actif = :true AND attribute_exists(expoPushToken)',
    ExpressionAttributeValues: { ':true': true },
  }));

  // Rappels réservés au premium (pas de push ni d'appel IA pour les autres).
  const withToken = (usersRes.Items || []).filter(hasPushToken);
  const users     = withToken.filter(u => isPremium(u));
  logSkipNonPremium('discipline-push-evening', withToken.length - users.length);
  const messages = [];

  for (const user of users) {
    const tz             = user.timezone || 'America/Montreal';
    const heureNotifSoir = user.heureNotifSoir || DEFAULT_HEURE_NOTIF_SOIR;

    if (user.notifSoirActive === false) continue;
    if (!isWithinWindow(getLocalHHMM(tz), heureNotifSoir)) continue;

    // Skip if already sent today
    if (user.eveningPushDate === getLocalDateString(tz)) continue;

    let signaux;
    try {
      signaux = await signauxRituelReutilisables(user, tz);
      if (signaux) console.log(JSON.stringify({ type: 'evening_reuse_rituel', userId: user.userId }));
      else signaux = await computeSignauxPourDemain(user.userId);
    } catch (e) {
      console.error(`Erreur invocation pilotage-soir pour ${user.userId}:`, e);
      continue;
    }
    if (signaux.length === 0) continue;

    messages.push(...messagesFor(user, {
      title: t(userLanguage(user), 'push.evening.title'),
      body:  formatSignauxSummary(signaux),
      data:  { screen: 'priorities' },
    }));

    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId: user.userId },
      UpdateExpression: 'SET eveningPushDate = :d',
      ExpressionAttributeValues: { ':d': getLocalDateString(tz) },
    }));
  }

  if (messages.length > 0) {
    const results = await sendExpoPush(messages);
    console.log(`Sent ${messages.length} evening push(es)`, results);
    await handleTickets(ddb, TABLE_USERS, 'discipline-push-evening', messages, results);
  } else {
    console.log('No evening pushes to send at this time');
  }

  return { sent: messages.length };
};
