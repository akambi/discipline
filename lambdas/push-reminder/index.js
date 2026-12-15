'use strict';

/**
 * discipline-push-reminder
 * EventBridge: every 15 minutes
 * Mobile equivalent of the Alexa CheckSignalRougeIntent routine: sends a
 * check-in push at the user's personal heureRappelSignal setting (default
 * 12:00) asking the precomputed `question` of today's first 'critique'
 * signal. If there is no critique signal today, nothing is sent — no
 * fallback to another signal type.
 * Tap opens the app on the signal-checkin screen, which — unlike the 18h
 * discipline-push-confirmation flow — shows a "tu retardes ton objectif"
 * message on "Pas encore".
 */

const { DynamoDBClient }                                             = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { t, userLanguage } = require('./i18n');
const { sendExpoPush }                                               = require('./expo-push');
const { isPremium, logSkipNonPremium } = require('./premium');
const { messagesFor, handleTickets, hasPushToken } = require('./push-tokens');

const REGION        = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS   = process.env.TABLE_USERS     || 'discipline_users';
const TABLE_SIGNAUX = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';

const DEFAULT_HEURE_RAPPEL_SIGNAL = '12:00';
const WINDOW_TOLERANCE_MINUTES    = 7; // matches half of the rate(15 minutes) EventBridge cadence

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

function getLocalDateString(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(new Date()); // YYYY-MM-DD
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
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
  logSkipNonPremium('discipline-push-reminder', withToken.length - users.length);
  const messages = [];

  for (const user of users) {
    const tz                = user.timezone || 'America/Montreal';
    const heureRappelSignal = user.heureRappelSignal || DEFAULT_HEURE_RAPPEL_SIGNAL;

    if (user.notifMidiActive === false) continue;
    if (!isWithinWindow(getLocalHHMM(tz), heureRappelSignal)) continue;

    const localDate = getLocalDateString(tz);
    if (user.reminderPushDate === localDate) continue; // already sent today

    // Today's signaux (not tomorrow's) — same key shape as GET /priorities/today
    const sigRes = await ddb.send(new GetCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId: user.userId, date: localDate },
    }));

    const signaux  = sigRes.Item?.signaux || [];
    const critique = signaux.find(s => s.signal === 'critique');
    if (!critique) continue; // no critique signal today => nothing to send

    // 1.6.0 : la question vient de l'IA, dans la langue du calcul des
    // priorités (`langue`, absent = fr). Si l'utilisateur a changé de langue
    // depuis, on affiche le texte de la tâche (écrit par lui) plutôt qu'une
    // question dans l'autre langue.
    const lang     = userLanguage(user);
    const question = (sigRes.Item?.langue || 'fr') === lang ? critique.question : null;

    messages.push(...messagesFor(user, {
      title: t(lang, 'push.reminder.title'),
      body:  question || critique.content,
      data:  {
        screen:           'signal-checkin',
        taskId:           critique.taskId,
        content:          critique.content,
        question:         question || critique.content,
        profilLie:        critique.profilLie,
        nonNegociableLie: critique.nonNegociableLie,
      },
    }));

    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId: user.userId },
      UpdateExpression: 'SET reminderPushDate = :d',
      ExpressionAttributeValues: { ':d': localDate },
    }));
  }

  if (messages.length > 0) {
    const results = await sendExpoPush(messages);
    console.log(`Sent ${messages.length} reminder push(es)`, results);
    await handleTickets(ddb, TABLE_USERS, 'discipline-push-reminder', messages, results);
  } else {
    console.log('No reminder pushes to send at this time');
  }

  return { sent: messages.length };
};
