'use strict';

const crypto = require('crypto');
const { DynamoDBClient }                                         = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand }                            = require('@aws-sdk/client-ses');
const jwt                                                        = require('jsonwebtoken');
const { v4: uuidv4 }                                             = require('uuid');
const { canonicalTimezone, FALLBACK_TIMEZONE } = require('./timezone');
const { createRedeemHandler }                                    = require('./redeem');
const i18n                                                       = require('./i18n');

const REGION              = process.env.DYNAMODB_REGION    || 'us-east-1';
const TABLE_USERS         = process.env.TABLE_USERS        || 'discipline_users';
const TABLE_TOKENS        = process.env.TABLE_MAGIC_TOKENS || 'discipline_magic_tokens';
const TABLE_CODES         = process.env.TABLE_ACCESS_CODES || 'discipline_access_codes';
const JWT_SECRET          = process.env.DISCIPLINE_JWT_SECRET;
const SES_FROM_EMAIL      = process.env.SES_FROM_EMAIL     || 'noreply@akambi-fagbohoun.com';
const APP_DEEP_LINK_BASE  = process.env.APP_DEEP_LINK_BASE || 'pilotage://verify';
const TOKEN_TTL_SECONDS   = 15 * 60; // 15 minutes
const JWT_EXPIRES_IN      = '30d';

// Comptes de démo pour la review (REVIEW_EMAILS, liste séparée par des virgules,
// et/ou REVIEW_EMAIL ; un seul REVIEW_CODE ; lus à chaque appel). Pour ces
// adresses : pas d'email, connexion par code.
const DEMO_MIN_CODE_LENGTH   = 8;
const DEMO_MAX_FAILURES      = 10;
const DEMO_LOCKOUT_SECONDS   = 60 * 60;
// Compteur d'échecs stocké dans discipline_magic_tokens sous une clé dédiée.
// handleVerify refuse explicitement les items qui portent un champ `kind`.
const DEMO_LOCKOUT_KEY       = 'demo_lockout';

function getReviewConfig() {
  const emails = new Set(
    [process.env.REVIEW_EMAILS, process.env.REVIEW_EMAIL]
      .flatMap(v => String(v || '').split(','))
      .map(e => e.toLowerCase().trim())
      .filter(Boolean),
  );
  const code = process.env.REVIEW_CODE || '';
  if (emails.size === 0 || code.length < DEMO_MIN_CODE_LENGTH) return null;
  return { emails, code };
}

function isReviewEmail(email) {
  const cfg = getReviewConfig();
  return !!cfg && cfg.emails.has(email);
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function logDemo(result, extra = {}) {
  console.log(JSON.stringify({ type: 'demo_login', result, ts: new Date().toISOString(), ...extra }));
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const ses = new SESClient({ region: 'us-east-1' }); // SES only in certain regions

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept-Language',
};

// 1.6.0 : langue de la requête (Accept-Language), français sans en-tête.
let requestLanguage = null;

function respond(statusCode, body) {
  const out = body && typeof body.error === 'string'
    ? { ...body, error: i18n.translateError(requestLanguage, body.error) }
    : body;
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(out) };
}

// ─── Magic Link — POST /auth/magic-link ───────────────────────────────────────

async function handleMagicLink(body) {
  const email = (body.email || '').toLowerCase().trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return respond(400, { error: 'Email invalide' });
  }

  if (isReviewEmail(email)) {
    logDemo('code_requested', { email });
    return respond(200, { success: true, mode: 'code' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  const ttl   = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  // 1.6.0 : langue choisie dans l'app avant la connexion. Gardée sur le jeton
  // pour la donner au compte s'il est créé à la vérification.
  const language = i18n.pickLanguage(body.language, requestLanguage);

  await ddb.send(new PutCommand({
    TableName: TABLE_TOKENS,
    Item: { token, email, ttl, language },
  }));

  const deepLink  = `${APP_DEEP_LINK_BASE}?token=${token}`;
  const webLink   = `https://pilotage.akambi.com/verify?token=${token}${language === 'en' ? '&lang=en' : ''}`;

  await ses.send(new SendEmailCommand({
    Source: `"RedSignal" <${SES_FROM_EMAIL}>`,
    Destination: { ToAddresses: [email] },
    Message: {
      Subject: { Data: i18n.t(language, 'email.magic.subject'), Charset: 'UTF-8' },
      Body: {
        Html: {
          Charset: 'UTF-8',
          Data: `
            <p>${i18n.t(language, 'email.magic.hello')}</p>
            <p>${i18n.t(language, 'email.magic.intro')}</p>
            <p><a href="${deepLink}" style="font-size:18px;font-weight:bold;">${i18n.t(language, 'email.magic.button')}</a></p>
            <p>${i18n.t(language, 'email.magic.browser')}<br>
            <a href="${webLink}">${webLink}</a></p>
            <p>${i18n.t(language, 'email.magic.expires')}</p>
          `,
        },
        Text: {
          Charset: 'UTF-8',
          Data: `${i18n.t(language, 'email.magic.subject')}\n\n${i18n.t(language, 'email.magic.textClick', { link: deepLink })}\n\n${i18n.t(language, 'email.magic.textOr', { link: webLink })}\n\n${i18n.t(language, 'email.magic.textExpires')}`,
        },
      },
    },
  }));

  return respond(200, { success: true, mode: 'link', message: 'Email envoyé' });
}

// ─── Verify — POST /auth/verify ───────────────────────────────────────────────

async function handleVerify(body) {
  const { token, timezone } = body;
  if (!token || typeof token !== 'string') {
    return respond(400, { error: 'Token requis' });
  }

  const res = await ddb.send(new GetCommand({
    TableName: TABLE_TOKENS,
    Key: { token },
  }));

  if (!res.Item || res.Item.kind || !res.Item.email) {
    return respond(401, { error: 'Lien invalide ou déjà utilisé' });
  }

  const now = Math.floor(Date.now() / 1000);
  if (res.Item.ttl < now) {
    return respond(401, { error: 'Lien expiré — demande un nouveau lien' });
  }

  const email = res.Item.email;

  // Delete token (one-time use)
  await ddb.send(new PutCommand({
    TableName: TABLE_TOKENS,
    Item: { ...res.Item, ttl: 0 }, // Expired immediately — DynamoDB TTL will clean up
  }));

  const session = await findOrCreateSession(email, timezone, i18n.normalizeLanguage(res.Item.language) || i18n.normalizeLanguage(body.language));
  return respond(200, session);
}

// ─── Session (find-or-create user + JWT) ──────────────────────────────────────

// Structure d'un nouveau compte : partagée par la connexion (magic link, code
// de démo) et par l'activation d'un code partenaire (page /club).
// 1.5.1 : fuseau envoyé par l'app (ou la page /club) ; à défaut seulement
// America/Toronto, journalisé. L'app le corrige ensuite à l'ouverture.
function newUserTimezone(timezone, origin) {
  const tz = canonicalTimezone(timezone);
  if (tz) return tz;
  console.log(JSON.stringify({ type: 'timezone_fallback', origin, received: typeof timezone === 'string' ? timezone.slice(0, 64) : null, fallback: FALLBACK_TIMEZONE }));
  return FALLBACK_TIMEZONE;
}

function buildNewUser(email, now = Date.now(), timezone = null, origin = 'auth', language = null) {
  return {
    userId:        uuidv4(),
    email,
    prenom:        email.split('@')[0],
    timezone:      newUserTimezone(timezone, origin),
    timezoneSource: 'auto',
    // 1.6.0 : langue choisie dans l'app (ou la page /club), français par défaut.
    language:      i18n.normalizeLanguage(language) || i18n.DEFAULT_LANGUAGE,
    expoPushToken: null,
    dateCreation:  new Date(now).toISOString(),
    profilsActifs: [],
    actif:         true,
    // 1.5.0 : onboarding à reprendre tant qu'il n'est pas terminé (absent =
    // terminé, pour les comptes antérieurs).
    onboardingStep: 'promesse',
  };
}

async function findOrCreateSession(email, timezone = null, language = null) {
  // Find or create user
  const userRes = await ddb.send(new QueryCommand({
    TableName: TABLE_USERS,
    IndexName: 'email-index',
    KeyConditionExpression: 'email = :email',
    ExpressionAttributeValues: { ':email': email },
    Limit: 1,
  }));

  let user = (userRes.Items || [])[0];
  let isNew = false;

  if (!user) {
    user = buildNewUser(email, Date.now(), timezone, 'auth', language);
    user.firstLoginAt = user.dateCreation;
    await ddb.send(new PutCommand({ TableName: TABLE_USERS, Item: user }));
    isNew = true;
  } else if (!user.firstLoginAt && user.createdVia === 'club') {
    // Compte créé par la page /club : première vraie connexion (entonnoir).
    // Les autres comptes existants ont été créés à leur première connexion.
    const nowIso = new Date().toISOString();
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS,
        Key: { userId: user.userId },
        UpdateExpression: 'SET firstLoginAt = :now',
        ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(firstLoginAt)',
        ExpressionAttributeValues: { ':now': nowIso },
      }));
      console.log(JSON.stringify({
        type: 'analytics', event: 'first_login', origin: 'auth', ts: nowIso,
        userId: user.userId, code: user.acquisition?.code ?? null,
      }));
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') console.error(JSON.stringify({ type: 'first_login_update_failed', error: e.message }));
    }
  }

  if (!JWT_SECRET) {
    throw new Error('DISCIPLINE_JWT_SECRET not set');
  }

  const jwtToken = jwt.sign(
    { userId: user.userId, email: user.email },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN },
  );

  return {
    token: jwtToken,
    userId: user.userId,
    email: user.email,
    prenom: user.prenom,
    timezone: user.timezone,
    // 1.6.0 : null pour un compte antérieur sans langue enregistrée (l'app
    // garde alors le français, voir docs/SPEC-i18n.md §3).
    language: i18n.normalizeLanguage(user.language),
    isNew,
  };
}

// ─── Code de démo — POST /auth/code ───────────────────────────────────────────

// Échecs comptés sur une fenêtre glissante d'une heure : au-delà, le compteur
// repart de zéro (le TTL DynamoDB n'est pas instantané, on vérifie nous-mêmes).
async function getDemoFailures() {
  const res  = await ddb.send(new GetCommand({ TableName: TABLE_TOKENS, Key: { token: DEMO_LOCKOUT_KEY } }));
  const item = res.Item;
  if (!item || item.ttl < Math.floor(Date.now() / 1000)) return { failures: 0, expired: true };
  return { failures: item.failures || 0, expired: false };
}

async function recordDemoFailure(reset) {
  const res = await ddb.send(new UpdateCommand({
    TableName: TABLE_TOKENS,
    Key: { token: DEMO_LOCKOUT_KEY },
    UpdateExpression: reset
      ? 'SET kind = :k, #ttl = :ttl, failures = :one'
      : 'SET kind = :k, #ttl = :ttl ADD failures :one',
    ExpressionAttributeNames: { '#ttl': 'ttl' },
    ExpressionAttributeValues: {
      ':k':   'demo_lockout',
      ':ttl': Math.floor(Date.now() / 1000) + DEMO_LOCKOUT_SECONDS,
      ':one': 1,
    },
    ReturnValues: 'UPDATED_NEW',
  }));
  return res.Attributes?.failures || 0;
}

async function handleCode(body) {
  const email = String(body.email || '').toLowerCase().trim();
  const code  = String(body.code || '').trim();
  const cfg   = getReviewConfig();

  if (!cfg || !cfg.emails.has(email)) {
    logDemo('rejected_not_review_email');
    return respond(401, { error: 'Code invalide' });
  }

  const { failures: previous, expired } = await getDemoFailures();
  if (previous >= DEMO_MAX_FAILURES) {
    logDemo('locked', { email });
    return respond(429, { error: 'Trop de tentatives — réessaie dans une heure' });
  }

  if (!safeEqual(code, cfg.code)) {
    const failures = await recordDemoFailure(expired);
    logDemo('failure', { email, failures });
    return respond(401, { error: 'Code invalide' });
  }

  await ddb.send(new DeleteCommand({ TableName: TABLE_TOKENS, Key: { token: DEMO_LOCKOUT_KEY } }));
  const session = await findOrCreateSession(email, body.timezone, i18n.normalizeLanguage(body.language));
  logDemo('success', { email, userId: session.userId, isNew: session.isNew });
  return respond(200, session);
}

// ─── Codes partenaires — POST /access-codes/redeem ────────────────────────────

const handleRedeem = createRedeemHandler({
  ddb, ses, respond, buildNewUser, isReviewEmail,
  TABLE_USERS, TABLE_TOKENS, TABLE_CODES, SES_FROM_EMAIL,
  secret: JWT_SECRET,
});

// ─── Router ───────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  requestLanguage = i18n.headerLanguage(event.headers);
  // Function URL (payload 2.0) : la méthode est dans requestContext.http.
  if ((event.httpMethod || event.requestContext?.http?.method) === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const path = event.path || event.rawPath || '';

  if (path.endsWith('/magic-link')) return handleMagicLink(body);
  if (path.endsWith('/verify'))     return handleVerify(body);
  if (path.endsWith('/code'))       return handleCode(body);
  if (path.endsWith('/access-codes/redeem')) return handleRedeem(body, event);

  return respond(404, { error: 'Route non trouvée' });
};
