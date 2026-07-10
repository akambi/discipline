'use strict';

/**
 * push-morning-signals
 * EventBridge: every 15 minutes
 * Sends "3 priorités du jour" push to users whose local time is ~08:00.
 */

const { DynamoDBClient }                                             = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { sendExpoPush }                                               = require('./expo-push');

const REGION        = process.env.DYNAMODB_REGION || 'ca-central-1';
const TABLE_USERS   = process.env.TABLE_USERS     || 'discipline_users';
const TABLE_SIGNAUX = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function getLocalHour(timezone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hour12: false });
    return parseInt(formatter.format(new Date()), 10);
  } catch {
    return -1;
  }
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

  const users    = (usersRes.Items || []).filter(u => u.expoPushToken);
  const messages = [];
  const today    = new Date().toISOString().slice(0, 10);

  for (const user of users) {
    const tz        = user.timezone || 'America/Montreal';
    const localHour = getLocalHour(tz);

    // Target window: 8h00 (the EventBridge fires every 15 min, so we get one hit per hour range)
    if (localHour !== 8) continue;

    // Skip if already sent today
    if (user.morningPushDate === getLocalDateString(tz)) continue;

    // Get today's signaux
    const sigRes = await ddb.send(new GetCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId: user.userId, date: getLocalDateString(tz) },
    }));

    const signaux = sigRes.Item?.signaux || [];
    if (signaux.length === 0) continue;

    const summary = signaux
      .slice(0, 3)
      .map((s, i) => `${i + 1}. ${s.content}`)
      .join('\n');

    messages.push({
      to:    user.expoPushToken,
      title: 'Tes 3 priorités du jour',
      body:  summary,
      data:  { screen: 'priorities' },
    });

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
  } else {
    console.log('No morning pushes to send at this time');
  }

  return { sent: messages.length };
};
