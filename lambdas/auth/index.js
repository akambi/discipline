'use strict';

const crypto = require('crypto');
const { DynamoDBClient }                                         = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand }                            = require('@aws-sdk/client-ses');
const jwt                                                        = require('jsonwebtoken');
const { v4: uuidv4 }                                             = require('uuid');

const REGION              = process.env.DYNAMODB_REGION    || 'ca-central-1';
const TABLE_USERS         = process.env.TABLE_USERS        || 'discipline_users';
const TABLE_TOKENS        = process.env.TABLE_MAGIC_TOKENS || 'discipline_magic_tokens';
const JWT_SECRET          = process.env.DISCIPLINE_JWT_SECRET;
const SES_FROM_EMAIL      = process.env.SES_FROM_EMAIL     || 'noreply@akambi-fagbohoun.com';
const APP_DEEP_LINK_BASE  = process.env.APP_DEEP_LINK_BASE || 'pilotage://auth/verify';
const TOKEN_TTL_SECONDS   = 15 * 60; // 15 minutes
const JWT_EXPIRES_IN      = '30d';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const ses = new SESClient({ region: 'us-east-1' }); // SES only in certain regions

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function respond(statusCode, body) {
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) };
}

// ─── Magic Link — POST /auth/magic-link ───────────────────────────────────────

async function handleMagicLink(body) {
  const email = (body.email || '').toLowerCase().trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return respond(400, { error: 'Email invalide' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  const ttl   = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;

  await ddb.send(new PutCommand({
    TableName: TABLE_TOKENS,
    Item: { token, email, ttl },
  }));

  const deepLink  = `${APP_DEEP_LINK_BASE}?token=${token}`;
  const webLink   = `https://pilotage.akambi-fagbohoun.com/auth/verify?token=${token}`;

  await ses.send(new SendEmailCommand({
    Source: SES_FROM_EMAIL,
    Destination: { ToAddresses: [email] },
    Message: {
      Subject: { Data: 'Connexion à Pilotage', Charset: 'UTF-8' },
      Body: {
        Html: {
          Charset: 'UTF-8',
          Data: `
            <p>Bonjour,</p>
            <p>Clique sur ce lien pour te connecter à Pilotage :</p>
            <p><a href="${deepLink}" style="font-size:18px;font-weight:bold;">Connexion à l'app</a></p>
            <p>Ou si tu lis cet email dans un navigateur :<br>
            <a href="${webLink}">${webLink}</a></p>
            <p>Ce lien expire dans 15 minutes.</p>
          `,
        },
        Text: {
          Charset: 'UTF-8',
          Data: `Connexion à Pilotage\n\nClique sur : ${deepLink}\n\nOu : ${webLink}\n\nExpire dans 15 minutes.`,
        },
      },
    },
  }));

  return respond(200, { success: true, message: 'Email envoyé' });
}

// ─── Verify — POST /auth/verify ───────────────────────────────────────────────

async function handleVerify(body) {
  const { token } = body;
  if (!token || typeof token !== 'string') {
    return respond(400, { error: 'Token requis' });
  }

  const res = await ddb.send(new GetCommand({
    TableName: TABLE_TOKENS,
    Key: { token },
  }));

  if (!res.Item) {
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
    user = {
      userId:        uuidv4(),
      email,
      prenom:        email.split('@')[0],
      timezone:      'America/Montreal',
      expoPushToken: null,
      dateCreation:  new Date().toISOString(),
      profilsActifs: [],
      actif:         true,
    };
    await ddb.send(new PutCommand({ TableName: TABLE_USERS, Item: user }));
    isNew = true;
  }

  if (!JWT_SECRET) {
    throw new Error('DISCIPLINE_JWT_SECRET not set');
  }

  const jwtToken = jwt.sign(
    { userId: user.userId, email: user.email },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN },
  );

  return respond(200, {
    token: jwtToken,
    userId: user.userId,
    email: user.email,
    prenom: user.prenom,
    timezone: user.timezone,
    isNew,
  });
}

// ─── Router ───────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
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

  return respond(404, { error: 'Route non trouvée' });
};
