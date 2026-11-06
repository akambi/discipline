'use strict';

const jwt      = require('jsonwebtoken');
const { DynamoDBClient }                                        = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, PutCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { v4: uuidv4 }                                             = require('uuid');
const { extractTask }                                            = require('./extractTask');
const { isPremium }                                              = require('./premium');

const REGION        = process.env.DYNAMODB_REGION  || 'us-east-1';
const TABLE_PROFILS = process.env.TABLE_PROFILS    || 'discipline_profils';
const TABLE_TASKS   = process.env.TABLE_TASKS      || 'discipline_tasks';
const TABLE_USERS   = process.env.TABLE_USERS      || 'discipline_users';
const JWT_SECRET    = process.env.DISCIPLINE_JWT_SECRET;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function respond(statusCode, body) {
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) };
}

function verifyJwt(event) {
  const authHeader = event.headers?.Authorization || event.headers?.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

async function getProfilsActifs(userId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_PROFILS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: 'actif = :true',
    ExpressionAttributeValues: { ':uid': userId, ':true': true },
  }));
  return (res.Items || []).sort((a, b) => a.priorite - b.priorite);
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  const claims = verifyJwt(event);
  if (!claims) {
    return respond(401, { error: 'Token JWT invalide ou manquant' });
  }

  const { userId } = claims;

  let body;
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { content } = body;
  if (!content) {
    return respond(400, { error: 'content est requis' });
  }

  // Capture = appel IA (coût) : réservée au premium, vérifié côté serveur
  // même si l'app verrouille déjà l'écran.
  const userRes = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  if (!isPremium(userRes.Item)) {
    return respond(402, { error: 'Fonction réservée à Premium', code: 'premium_required' });
  }

  const profilsActifs = await getProfilsActifs(userId);

  if (profilsActifs.length > 2) {
    return respond(400, {
      error: `Max 2 profils actifs autorisés. ${profilsActifs.length} profils actifs détectés.`,
    });
  }

  const extracted = await extractTask(content, profilsActifs);

  const taskId = uuidv4();
  const task = {
    userId,
    taskId,
    content,
    category:         extracted.category         || 'personnel',
    deadline:         extracted.deadline         || null,
    profilLie:        extracted.profilLie        || null,
    nonNegociableLie: extracted.nonNegociableLie || null,
    statut:           'en_cours',
    createdAt:        new Date().toISOString(),
    dateCompletion:   null,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_TASKS, Item: task }));

  return respond(200, {
    success: true,
    taskId,
    category:         task.category,
    profilLie:        task.profilLie,
    nonNegociableLie: task.nonNegociableLie,
  });
};
