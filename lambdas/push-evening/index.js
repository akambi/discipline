'use strict';

/**
 * push-evening-collect
 * EventBridge: every 15 minutes
 * Sends "Bilan du soir" push to users whose local time is ~21:00.
 * Tap opens the app on the task list filtered on "en_cours".
 */

const { DynamoDBClient }                               = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const REGION      = process.env.DYNAMODB_REGION || 'ca-central-1';
const TABLE_USERS = process.env.TABLE_USERS     || 'discipline_users';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

// Reuse expo-push helper (same code — could be a shared layer in production)
const { sendExpoPush } = require('./expo-push');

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
    return formatter.format(new Date());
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

  for (const user of users) {
    const tz        = user.timezone || 'America/Montreal';
    const localHour = getLocalHour(tz);

    if (localHour !== 21) continue;

    // Skip if already sent today
    if (user.eveningPushDate === getLocalDateString(tz)) continue;

    messages.push({
      to:    user.expoPushToken,
      title: 'Bilan du soir',
      body:  'Quelles tâches as-tu complétées aujourd\'hui ?',
      data:  { screen: 'tasks', filter: 'en_cours' },
    });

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
  } else {
    console.log('No evening pushes to send at this time');
  }

  return { sent: messages.length };
};
