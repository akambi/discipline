'use strict';

/**
 * push-morning-signals
 * EventBridge: every 15 minutes
 * Sends "3 priorités du jour" push to each user whose local time matches
 * their personal heureNotifMatin setting (default 08:00).
 */

const { DynamoDBClient }                                             = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { t, userLanguage } = require('./i18n');
const { sendExpoPush }                                               = require('./expo-push');
const { isPremium, logSkipNonPremium } = require('./premium');
const { messagesFor, handleTickets, hasPushToken } = require('./push-tokens');
const { noticeFor, expiredToLog, noticeMessage } = require('./complimentaryNotices');

const REGION        = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS   = process.env.TABLE_USERS     || 'discipline_users';
const TABLE_SIGNAUX = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';

const DEFAULT_HEURE_NOTIF_MATIN = '08:00';
const WINDOW_TOLERANCE_MINUTES  = 7; // matches half of the rate(15 minutes) EventBridge cadence

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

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

const MAX_LINE_LENGTH = 60;
const MAX_BODY_LENGTH = 178; // safe margin for lock-screen push previews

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

function getLocalDateString(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(new Date()); // YYYY-MM-DD
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function logAnalytics(event, fields) {
  console.log(JSON.stringify({ type: 'analytics', event, origin: 'push-morning', ts: new Date().toISOString(), ...fields }));
}

// Fin des accès offerts (codes partenaires) : voir complimentaryNotices.js.
// Traité pour tous les utilisateurs scannés, y compris sans jeton push
// (l'événement complimentary_expired est journalisé quand même).
async function processComplimentaryNotices(allUsers, messages) {
  const now = Date.now();
  for (const user of allUsers) {
    if (!user.complimentaryUntil || user.complimentary === true) continue;
    const code = user.acquisition?.code ?? null;

    if (expiredToLog(user, now)) {
      try {
        await ddb.send(new UpdateCommand({
          TableName: TABLE_USERS,
          Key: { userId: user.userId },
          UpdateExpression: 'SET complimentaryExpiredLogged = :u',
          ConditionExpression: 'complimentaryUntil = :u AND (attribute_not_exists(complimentaryExpiredLogged) OR complimentaryExpiredLogged <> :u)',
          ExpressionAttributeValues: { ':u': user.complimentaryUntil },
        }));
        logAnalytics('complimentary_expired', { userId: user.userId, code, subscribed: isPremium(user, now) });
      } catch (e) {
        if (e.name !== 'ConditionalCheckFailedException') throw e;
      }
      continue;
    }

    const notice = noticeFor(user, now);
    if (!notice || !hasPushToken(user) || user.notifMatinActive === false) continue;
    const tz = user.timezone || 'America/Montreal';
    if (!isWithinWindow(getLocalHHMM(tz), user.heureNotifMatin || DEFAULT_HEURE_NOTIF_MATIN)) continue;

    const attr = notice.kind === 'j3' ? 'complimentaryNoticeJ3' : 'complimentaryNoticeJ0';
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS,
        Key: { userId: user.userId },
        UpdateExpression: 'SET #m = :u',
        ConditionExpression: 'complimentaryUntil = :u AND (attribute_not_exists(#m) OR #m <> :u)',
        ExpressionAttributeNames: { '#m': attr },
        ExpressionAttributeValues: { ':u': user.complimentaryUntil },
      }));
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') continue;
      throw e;
    }
    messages.push(...messagesFor(user, noticeMessage(user, notice)));
    logAnalytics('complimentary_expiring_notified', { userId: user.userId, code, days_left: notice.daysLeft });
  }
}

exports.handler = async () => {
  const usersRes = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'actif = :true AND (attribute_exists(expoPushToken) OR attribute_exists(complimentaryUntil))',
    ExpressionAttributeValues: { ':true': true },
  }));

  const messages = [];
  await processComplimentaryNotices(usersRes.Items || [], messages);

  // Rappels réservés au premium (pas de push ni d'appel IA pour les autres).
  const withToken = (usersRes.Items || []).filter(hasPushToken);
  const users     = withToken.filter(u => isPremium(u));
  logSkipNonPremium('discipline-push-morning', withToken.length - users.length);
  const today    = new Date().toISOString().slice(0, 10);

  for (const user of users) {
    const tz              = user.timezone || 'America/Montreal';
    const heureNotifMatin = user.heureNotifMatin || DEFAULT_HEURE_NOTIF_MATIN;

    if (user.notifMatinActive === false) continue;
    if (!isWithinWindow(getLocalHHMM(tz), heureNotifMatin)) continue;

    // Skip if already sent today
    if (user.morningPushDate === getLocalDateString(tz)) continue;

    // Get today's signaux
    const sigRes = await ddb.send(new GetCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId: user.userId, date: getLocalDateString(tz) },
    }));

    const signaux = sigRes.Item?.signaux || [];
    if (signaux.length === 0) continue;

    messages.push(...messagesFor(user, {
      title: t(userLanguage(user), 'push.morning.title'),
      body:  formatSignauxSummary(signaux),
      data:  { screen: 'priorities' },
    }));

    // Mark sent
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId: user.userId },
      UpdateExpression: 'SET morningPushDate = :d',
      ExpressionAttributeValues: { ':d': getLocalDateString(tz) },
    }));
  }

  if (messages.length > 0) {
    const results = await sendExpoPush(messages);
    console.log(`Sent ${messages.length} morning push(es)`, results);
    await handleTickets(ddb, TABLE_USERS, 'discipline-push-morning', messages, results);
  } else {
    console.log('No morning pushes to send at this time');
  }

  return { sent: messages.length };
};
