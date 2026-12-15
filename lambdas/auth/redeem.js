'use strict';

// POST /access-codes/redeem — activation d'un code partenaire depuis la page
// web https://pilotage.akambi.com/club (jamais depuis l'app : règle 3.1.1
// d'Apple et règles de paiement de Google Play). Voir docs/spec-codes-partenaires.md.

const crypto = require('crypto');
const { GetCommand, QueryCommand, UpdateCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { SendEmailCommand } = require('@aws-sdk/client-ses');
const { isPremium, storeActive } = require('./premium');
const { accessEndFromNow, formatDayMonth, DEFAULT_TIMEZONE } = require('./localTime');
const { installLinks, welcomeEmail, alreadyActiveEmail } = require('./welcomeEmail');
const i18n = require('./i18n');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE  = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

// Limites anti-abus (fenêtres fixes d'une heure).
const RL_WINDOW_SECONDS   = 60 * 60;
const RL_MAX_PER_IP       = 10;
const RL_MAX_UNKNOWN_IP   = 5;
const RL_MAX_PER_EMAIL    = 3;

const MESSAGES = {
  invalid_email:      'Adresse email invalide.',
  consent_required:   'Accepte la politique de confidentialité pour continuer.',
  invalid_code:       'Ce code n\'existe pas. Vérifie l\'orthographe.',
  unknown_code:       'Ce code n\'existe pas. Vérifie l\'orthographe.',
  expired_code:       'Ce code n\'est plus valable (période terminée).',
  not_yet_valid:      'Ce code n\'est pas encore valable.',
  code_full:          'Ce code a atteint son nombre maximal d\'activations.',
  already_active:     'Cette adresse a déjà un accès RedSignal Premium actif. On t\'a envoyé un email avec les détails.',
  already_redeemed:   'Cette adresse a déjà utilisé un code partenaire. On t\'a envoyé un email avec les détails.',
  too_many_attempts:  'Trop de tentatives. Réessaie dans une heure.',
};

const STATUS = {
  invalid_email: 400, consent_required: 400, invalid_code: 404, unknown_code: 404,
  expired_code: 410, not_yet_valid: 410, code_full: 409,
  already_active: 409, already_redeemed: 409, too_many_attempts: 429,
};

function normalizeCode(c) {
  return String(c || '').toUpperCase().replace(/\s+/g, '');
}

function hashKey(value, secret) {
  return crypto.createHmac('sha256', secret || 'redeem').update(String(value)).digest('hex').slice(0, 32);
}

/** État d'un code à l'instant now : 'ok' ou le code d'erreur. */
function codeState(item, now = Date.now()) {
  if (!item) return 'unknown_code';
  if (item.active !== true) return 'expired_code';
  const from  = Date.parse(item.validFrom || '');
  const until = Date.parse(item.validUntil || '');
  if (Number.isFinite(from) && from > now) return 'not_yet_valid';
  if (!Number.isFinite(until) || until < now) return 'expired_code';
  if (Number.isInteger(item.maxRedemptions) && (item.redemptionCount || 0) >= item.maxRedemptions) return 'code_full';
  return 'ok';
}

function createRedeemHandler(deps) {
  const {
    ddb, ses, respond, buildNewUser, isReviewEmail,
    TABLE_USERS, TABLE_TOKENS, TABLE_CODES, SES_FROM_EMAIL, secret,
  } = deps;

  function log(type, fields) {
    console.log(JSON.stringify({ type, ts: new Date().toISOString(), ...fields }));
  }

  // 1.6.0 : la page /club envoie `language` ; texte français sans ce champ.
  function failIn(reason, extra = {}, lang = 'fr') {
    log('access_code_rejected', { reason, ...extra });
    return respond(STATUS[reason], { error: lang === 'en' ? i18n.t('en', `redeem.${reason}`) : MESSAGES[reason], code: reason });
  }

  // Compteur à fenêtre fixe dans discipline_magic_tokens (même table que le
  // blocage du code de démo). `kind` : handleVerify refuse ces items.
  function rlKey(scope, value, now) {
    const bucket = Math.floor(now / 1000 / RL_WINDOW_SECONDS);
    return `redeem_rl#${scope}#${hashKey(value, secret)}#${bucket}`;
  }

  async function bump(scope, value, now) {
    const res = await ddb.send(new UpdateCommand({
      TableName: TABLE_TOKENS,
      Key: { token: rlKey(scope, value, now) },
      UpdateExpression: 'SET kind = :k, #ttl = :ttl ADD n :one',
      ExpressionAttributeNames: { '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':k':   'redeem_rl',
        ':ttl': (Math.floor(now / 1000 / RL_WINDOW_SECONDS) + 2) * RL_WINDOW_SECONDS,
        ':one': 1,
      },
      ReturnValues: 'UPDATED_NEW',
    }));
    return res.Attributes?.n || 0;
  }

  async function peek(scope, value, now) {
    const res = await ddb.send(new GetCommand({ TableName: TABLE_TOKENS, Key: { token: rlKey(scope, value, now) } }));
    return res.Item?.n || 0;
  }

  async function sendEmail(email, content) {
    await ses.send(new SendEmailCommand({
      Source: `"RedSignal" <${SES_FROM_EMAIL}>`,
      Destination: { ToAddresses: [email] },
      Message: {
        Subject: { Data: content.subject, Charset: 'UTF-8' },
        Body: {
          Html: { Charset: 'UTF-8', Data: content.html },
          Text: { Charset: 'UTF-8', Data: content.text },
        },
      },
    }));
  }

  async function trySendEmail(email, content, logFields) {
    try {
      await sendEmail(email, content);
      return true;
    } catch (e) {
      log('access_code_email_failed', { ...logFields, error: e.name || e.message });
      return false;
    }
  }

  // Détail envoyé par email (jamais affiché sur la page, voir spec §15 Q1).
  function alreadyDetail(user, now, lang = 'fr') {
    const tz = user.timezone || DEFAULT_TIMEZONE;
    if (storeActive(user, now)) return i18n.t(lang, 'already.storeActive');
    if (user.complimentary === true) return i18n.t(lang, 'already.permanent');
    const until = Date.parse(user.complimentaryUntil || '');
    if (Number.isFinite(until) && until > now) {
      return i18n.t(lang, 'already.until', { date: untilLabelFor(lang, user.complimentaryUntil, tz) });
    }
    const label = user.acquisition?.label;
    return label ? i18n.t(lang, 'already.redeemedLabel', { label }) : i18n.t(lang, 'already.redeemed');
  }

  // « 11/01/2027 » en français (inchangé), « Jan 11, 2027 » en anglais.
  function untilLabelFor(lang, iso, tz) {
    return lang === 'en' ? i18n.formatShortDate('en', iso, tz, true) : formatDayMonth(iso, tz, true);
  }

  async function findUser(email) {
    const res = await ddb.send(new QueryCommand({
      TableName: TABLE_USERS,
      IndexName: 'email-index',
      KeyConditionExpression: 'email = :email',
      ExpressionAttributeValues: { ':email': email },
      Limit: 1,
    }));
    return (res.Items || [])[0] || null;
  }

  async function getCode(code) {
    const res = await ddb.send(new GetCommand({ TableName: TABLE_CODES, Key: { code } }));
    return res.Item || null;
  }

  return async function handleRedeem(body, event = {}) {
    const now   = Date.now();
    const nowIso = new Date(now).toISOString();
    const ip    = event.requestContext?.http?.sourceIp || event.requestContext?.identity?.sourceIp || 'unknown';
    const code  = normalizeCode(body.code);
    const email = String(body.email || '').toLowerCase().trim();
    const lang  = i18n.normalizeLanguage(body.language) || i18n.DEFAULT_LANGUAGE;
    const fail  = (reason, extra = {}) => failIn(reason, extra, lang);

    // 1. Limites par IP (avant toute lecture du code : on ne peut pas deviner).
    if (await peek('ipfail', ip, now) >= RL_MAX_UNKNOWN_IP) return fail('too_many_attempts', { scope: 'ipfail' });
    if (await bump('ip', ip, now) > RL_MAX_PER_IP) return fail('too_many_attempts', { scope: 'ip' });

    // 2. Validation des champs.
    if (!email || !EMAIL_RE.test(email) || email.length > 254) return fail('invalid_email');
    if (body.consent !== true) return fail('consent_required');
    if (!CODE_RE.test(code)) {
      await bump('ipfail', ip, now);
      return fail('invalid_code');
    }
    if (await bump('email', email, now) > RL_MAX_PER_EMAIL) return fail('too_many_attempts', { scope: 'email' });

    // 3. Code.
    const item  = await getCode(code);
    const state = codeState(item, now);
    if (state === 'unknown_code') {
      await bump('ipfail', ip, now);
      return fail('unknown_code', { code });
    }
    if (state !== 'ok') return fail(state, { code });

    // 4. Utilisateur.
    if (isReviewEmail(email)) return fail('already_active', { code, review: true });
    const existing = await findUser(email);
    if (existing && (existing.acquisition || isPremium(existing, now))) {
      const reason = isPremium(existing, now) ? 'already_active' : 'already_redeemed';
      await trySendEmail(email, alreadyActiveEmail({ email, detail: alreadyDetail(existing, now, lang), lang }), { code, reason });
      return fail(reason, { code, userId: existing.userId });
    }

    const user  = existing || { ...buildNewUser(email, now, body?.timezone, 'club', lang), createdVia: 'club' };
    const tz    = user.timezone || DEFAULT_TIMEZONE;
    const until = accessEndFromNow(item.durationDays, tz, now);
    const acquisition = {
      code, label: item.label, partnerType: item.partnerType || 'autre', redeemedAt: nowIso, consentAt: nowIso,
    };

    // 5. Écriture atomique : compteur du code + utilisateur.
    const codeUpdate = {
      Update: {
        TableName: TABLE_CODES,
        Key: { code },
        UpdateExpression: 'SET redemptionCount = if_not_exists(redemptionCount, :zero) + :one, updatedAt = :now',
        ConditionExpression: 'attribute_exists(code) AND active = :t AND validUntil >= :now '
          + 'AND (attribute_not_exists(validFrom) OR validFrom <= :now) '
          + 'AND (attribute_not_exists(maxRedemptions) OR attribute_not_exists(redemptionCount) OR redemptionCount < maxRedemptions)',
        ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':t': true, ':now': nowIso },
      },
    };
    const userWrite = existing
      ? {
          Update: {
            TableName: TABLE_USERS,
            Key: { userId: user.userId },
            UpdateExpression: 'SET complimentaryUntil = :u, complimentaryLabel = :l, acquisition = :a, complimentaryUpdatedAt = :now',
            ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(acquisition)',
            ExpressionAttributeValues: { ':u': until, ':l': item.label, ':a': acquisition, ':now': nowIso },
          },
        }
      : {
          Put: {
            TableName: TABLE_USERS,
            Item: { ...user, complimentaryUntil: until, complimentaryLabel: item.label, acquisition, complimentaryUpdatedAt: nowIso },
            ConditionExpression: 'attribute_not_exists(userId)',
          },
        };

    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: [codeUpdate, userWrite] }));
    } catch (e) {
      if (e.name !== 'TransactionCanceledException') throw e;
      const reasons = e.CancellationReasons || [];
      if (reasons[0]?.Code === 'ConditionalCheckFailed') {
        const s = codeState(await getCode(code), Date.now());
        return fail(s === 'ok' ? 'code_full' : s, { code, race: true });
      }
      return fail('already_redeemed', { code, race: true });
    }

    // 6. Email de bienvenue (un échec n'annule pas l'activation).
    const emailSent = await trySendEmail(
      email,
      welcomeEmail({ email, label: item.label, untilLabel: untilLabelFor(lang, until, tz), lang }),
      { code },
    );

    log('analytics', {
      event: 'access_code_redeemed', origin: 'web',
      code, label: item.label, partnerType: acquisition.partnerType,
      userId: user.userId, isNewUser: !existing, emailSent,
    });

    return respond(200, {
      success: true,
      until,
      untilLabel: lang === 'en' ? i18n.formatShortDate('en', until, tz) : formatDayMonth(until, tz),
      label: item.label,
      emailSent,
      install: installLinks(),
    });
  };
}

module.exports = { createRedeemHandler, codeState, normalizeCode, MESSAGES };
