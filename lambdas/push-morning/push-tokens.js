'use strict';

// Jetons push multi-appareils — IDENTIQUE dans push-morning, push-reminder,
// push-evening et push-confirmation (même convention que expo-push.js et
// premium.js ; tests/push-tokens.test.js vérifie que les copies sont identiques).
//
// discipline_users.pushTokens : { [expoPushToken]: { platform, updatedAt } }
// discipline_users.expoPushToken : dernier appareil (compatibilité app < 1.3).

const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');

// Message → { userId, token, platform }, sans polluer la charge envoyée à Expo.
const META = new WeakMap();

function tokensOf(user) {
  const tokens = new Map();
  for (const [token, info] of Object.entries(user?.pushTokens || {})) {
    tokens.set(token, info?.platform || 'unknown');
  }
  if (user?.expoPushToken && !tokens.has(user.expoPushToken)) tokens.set(user.expoPushToken, 'unknown');
  return [...tokens].map(([token, platform]) => ({ token, platform }));
}

function hasPushToken(user) {
  return tokensOf(user).length > 0;
}

/** Un message par appareil de l'utilisateur. */
function messagesFor(user, message) {
  return tokensOf(user).map(({ token, platform }) => {
    const m = { ...message, to: token };
    META.set(m, { userId: user.userId, token, platform, user });
    return m;
  });
}

const suffix = t => String(t).slice(-8, -1);

/**
 * Journalise les tickets Expo (une ligne JSON) et retire les jetons
 * DeviceNotRegistered (app désinstallée, jeton périmé).
 */
async function handleTickets(ddb, tableUsers, lambdaName, messages, results) {
  const summary = { type: 'push_tickets', lambda: lambdaName, sent: messages.length, ok: 0, byPlatform: {}, errors: [] };
  const stale = [];

  messages.forEach((m, i) => {
    const meta = META.get(m) || {};
    const r    = (results || [])[i];
    const p    = meta.platform || 'unknown';
    summary.byPlatform[p] = (summary.byPlatform[p] || 0) + 1;
    if (r?.status === 'ok') { summary.ok++; return; }
    if (!r) return;
    const error = r.details?.error || r.message || 'unknown';
    summary.errors.push({ platform: p, token: suffix(m.to), error });
    if (error === 'DeviceNotRegistered' && meta.userId) stale.push(meta);
  });
  console.log(JSON.stringify(summary));

  for (const { userId, token, user } of stale) {
    try {
      if (user?.pushTokens?.[token]) {
        await ddb.send(new UpdateCommand({
          TableName: tableUsers,
          Key: { userId },
          UpdateExpression: 'REMOVE pushTokens.#t',
          ExpressionAttributeNames: { '#t': token },
        }));
      }
      if (user?.expoPushToken === token) {
        await ddb.send(new UpdateCommand({
          TableName: tableUsers,
          Key: { userId },
          UpdateExpression: 'REMOVE expoPushToken',
          ConditionExpression: 'expoPushToken = :t',
          ExpressionAttributeValues: { ':t': token },
        }));
      }
      console.log(JSON.stringify({ type: 'push_token_removed', lambda: lambdaName, userId, token: suffix(token) }));
    } catch (e) {
      console.error(`Retrait du jeton ${suffix(token)} pour ${userId} impossible:`, e.name);
    }
  }
  return summary;
}

module.exports = { tokensOf, hasPushToken, messagesFor, handleTickets };
