'use strict';

/**
 * discipline-revenuecat-webhook
 *
 * Reçoit les webhooks RevenueCat et enregistre le statut d'abonnement dans
 * discipline_users.abonnement (status, productId, expiresAt, isTrial…).
 * app_user_id = userId interne (Purchases.logIn côté app).
 *
 * Authentification : RevenueCat envoie l'en-tête Authorization configuré dans
 * son tableau de bord ; il est comparé à REVENUECAT_WEBHOOK_AUTH.
 *
 * Toujours 200 pour un événement authentifié, même ignoré : sinon RevenueCat
 * réessaie pendant des heures. Seules les erreurs inattendues (DynamoDB
 * indisponible…) renvoient 500 pour profiter de ses retries.
 *
 * Dépendances : le SDK AWS v3 fourni par le runtime nodejs22.x (pas de node_modules).
 */

const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, UpdateCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');

const REGION      = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS = process.env.TABLE_USERS     || 'discipline_users';
const ENTITLEMENT = 'premium';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function respond(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function log(type, fields) {
  console.log(JSON.stringify({ type, ts: new Date().toISOString(), ...fields }));
}

function isAuthorized(event) {
  const expected = process.env.REVENUECAT_WEBHOOK_AUTH;
  if (!expected) return false;
  const got = event.headers?.authorization ?? event.headers?.Authorization ?? '';
  const a = crypto.createHash('sha256').update(String(got)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

const isAnonymous = id => typeof id === 'string' && id.startsWith('$RCAnonymousID:');

// L'événement peut porter l'id anonyme (achat avant logIn) : on cherche
// l'identifiant interne parmi les alias.
function resolveUserId(ev) {
  const candidates = [ev.app_user_id, ev.original_app_user_id, ...(ev.aliases || [])];
  return candidates.find(id => typeof id === 'string' && id && !isAnonymous(id)) || null;
}

function toIso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Événement RevenueCat → nouvel état d'abonnement + événement analytique.
// null = événement sans effet sur le statut (journalisé seulement).
function mapEvent(ev) {
  const isTrial = ev.period_type === 'TRIAL';
  switch (ev.type) {
    case 'INITIAL_PURCHASE':
      return { status: isTrial ? 'trial' : 'active', isTrial, analytics: isTrial ? 'trial_started' : 'purchase_completed' };
    case 'RENEWAL':
      // Inclut la conversion d'un essai en abonnement payant.
      return { status: 'active', isTrial: false, analytics: 'purchase_completed', extra: { renewal: true, from_trial: !!ev.is_trial_conversion } };
    case 'UNCANCELLATION':
    case 'SUBSCRIPTION_EXTENDED':
      return { status: isTrial ? 'trial' : 'active', isTrial };
    case 'CANCELLATION':
      return { status: 'cancelled', isTrial, analytics: 'subscription_cancelled', extra: { cancel_reason: ev.cancel_reason ?? null } };
    case 'BILLING_ISSUE':
      return { status: 'billing_issue', isTrial };
    case 'EXPIRATION':
      return { status: 'expired', isTrial: false, analytics: 'expired', extra: { expiration_reason: ev.expiration_reason ?? null } };
    default:
      return null; // TEST, PRODUCT_CHANGE, SUBSCRIPTION_PAUSED, NON_RENEWING_PURCHASE, TRANSFER…
  }
}

async function applyState(userId, ev, mapped) {
  const abonnement = {
    status:      mapped.status,
    productId:   ev.product_id ?? null,
    expiresAt:   toIso(ev.expiration_at_ms),
    isTrial:     mapped.isTrial,
    store:       ev.store ?? null,
    environment: ev.environment ?? null,
    lastEventId: ev.id,
    lastEventAt: ev.event_timestamp_ms,
    updatedAt:   new Date().toISOString(),
  };

  // Condition atomique : l'utilisateur existe ET l'événement est plus récent
  // que le dernier appliqué (webhooks hors d'ordre / rejoués ignorés).
  try {
    const res = await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId },
      UpdateExpression: 'SET abonnement = :a',
      ConditionExpression:
        'attribute_exists(userId) AND (attribute_not_exists(abonnement.lastEventAt) OR abonnement.lastEventAt < :ts '
        + 'OR (abonnement.lastEventAt = :ts AND abonnement.lastEventId <> :id))',
      ExpressionAttributeValues: { ':a': abonnement, ':ts': ev.event_timestamp_ms, ':id': ev.id },
      // Attribution des achats aux codes partenaires (acquisition.code).
      ReturnValues: 'ALL_NEW',
    }));
    return { result: 'applied', user: res?.Attributes || null };
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
    const cur = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId }, ProjectionExpression: 'userId' }));
    return { result: cur.Item ? 'stale' : 'unknown_user', user: null };
  }
}

async function handleTransfer(ev) {
  // Le compte store passe d'un utilisateur à un autre : les anciens perdent l'accès.
  // Le nouveau est mis à jour par la sync de son app (POST /subscription/sync).
  const from = (ev.transferred_from || []).filter(id => !isAnonymous(id));
  for (const userId of from) {
    const { result: r } = await applyState(userId, { ...ev, expiration_at_ms: ev.event_timestamp_ms }, { status: 'expired', isTrial: false });
    log('revenuecat_transfer', { userId, result: r, to: (ev.transferred_to || []).filter(id => !isAnonymous(id)) });
  }
}

exports.handler = async (event) => {
  if (!isAuthorized(event)) {
    log('revenuecat_webhook_unauthorized', {});
    return respond(401, { error: 'Unauthorized' });
  }

  let body;
  try {
    body = typeof event.body === 'string'
      ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body)
      : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const ev = body.event;
  if (!ev || !ev.type || !ev.id) return respond(400, { error: 'event manquant' });

  const base = { eventId: ev.id, eventType: ev.type, environment: ev.environment, store: ev.store, productId: ev.product_id };

  if (ev.type === 'TRANSFER') {
    await handleTransfer(ev);
    return respond(200, { ok: true });
  }

  if (Array.isArray(ev.entitlement_ids) && ev.entitlement_ids.length > 0 && !ev.entitlement_ids.includes(ENTITLEMENT)) {
    log('revenuecat_event_ignored', { ...base, reason: 'other_entitlement' });
    return respond(200, { ok: true, ignored: 'other_entitlement' });
  }

  const mapped = mapEvent(ev);
  if (!mapped) {
    log('revenuecat_event_ignored', { ...base, reason: 'no_status_change' });
    return respond(200, { ok: true, ignored: 'no_status_change' });
  }

  const userId = resolveUserId(ev);
  if (!userId) {
    log('revenuecat_event_ignored', { ...base, reason: 'anonymous_user' });
    return respond(200, { ok: true, ignored: 'anonymous_user' });
  }

  const { result, user } = await applyState(userId, ev, mapped);
  log('revenuecat_event', { ...base, userId, status: mapped.status, result });

  if (result === 'applied' && mapped.analytics) {
    log('analytics', {
      event:       mapped.analytics,
      userId,
      source:      'webhook',
      platform:    ev.store === 'APP_STORE' ? 'ios' : ev.store === 'PLAY_STORE' ? 'android' : (ev.store ?? null),
      productId:   ev.product_id ?? null,
      environment: ev.environment ?? null,
      price:       ev.price_in_purchased_currency ?? null,
      currency:    ev.currency ?? null,
      priceUsd:    ev.price ?? null,
      countryCode: ev.country_code ?? null,
      acquisitionCode: user?.acquisition?.code ?? null,
      ...(mapped.extra || {}),
    });
  }

  return respond(200, { ok: true, result });
};

module.exports._internal = { mapEvent, resolveUserId };
