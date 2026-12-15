'use strict';

const jwt      = require('jsonwebtoken');
const { DynamoDBClient }                                        = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, PutCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { v4: uuidv4 }                                             = require('uuid');
const { extractTask }                                            = require('./extractTask');
const { isPremium }                                              = require('./premium');
const i18n                                                      = require('./i18n');
const { contexteLocal }                                          = require('./goalContext');

const REGION        = process.env.DYNAMODB_REGION  || 'us-east-1';
const TABLE_PROFILS = process.env.TABLE_PROFILS    || 'discipline_profils';
const TABLE_TASKS   = process.env.TABLE_TASKS      || 'discipline_tasks';
const TABLE_USERS   = process.env.TABLE_USERS      || 'discipline_users';
const JWT_SECRET    = process.env.DISCIPLINE_JWT_SECRET;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

// clientTaskId : identifiant généré par l'app (file hors ligne du rituel). Le
// renvoi d'une tâche déjà enregistrée renvoie la tâche existante, sans nouvel
// appel IA ni doublon.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TASK_SOURCES = new Set(['capture', 'rituel']);

function taskResponse(task) {
  return respond(200, {
    success:          true,
    taskId:           task.taskId,
    category:         task.category,
    profilLie:        task.profilLie,
    nonNegociableLie: task.nonNegociableLie,
  });
}

// Lu par push-evening : les priorités calculées par le rituel ne sont
// réutilisées à 21 h que si aucune tâche n'a changé depuis.
async function touchTasksUpdatedAt(userId) {
  await ddb.send(new UpdateCommand({
    TableName: TABLE_USERS,
    Key: { userId },
    UpdateExpression: 'SET tasksUpdatedAt = :now',
    ConditionExpression: 'attribute_exists(userId)',
    ExpressionAttributeValues: { ':now': new Date().toISOString() },
  })).catch(e => console.error('tasksUpdatedAt error:', e.name));
}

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
  requestLanguage = i18n.headerLanguage(event.headers);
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

  const { content, clientTaskId, source } = body;
  if (!content) {
    return respond(400, { error: 'content est requis' });
  }
  if (clientTaskId !== undefined && (typeof clientTaskId !== 'string' || !UUID_RE.test(clientTaskId))) {
    return respond(400, { error: 'clientTaskId doit être un UUID v4' });
  }

  // Capture = appel IA (coût) : réservée au premium, vérifié côté serveur
  // même si l'app verrouille déjà l'écran.
  const userRes = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  if (!isPremium(userRes.Item)) {
    return respond(402, { error: 'Fonction réservée à Premium', code: 'premium_required' });
  }

  if (clientTaskId) {
    const existing = await ddb.send(new GetCommand({ TableName: TABLE_TASKS, Key: { userId, taskId: clientTaskId } }));
    if (existing.Item) return taskResponse(existing.Item);
  }

  const profilsActifs = await getProfilsActifs(userId);

  if (profilsActifs.length > 2) {
    return respond(400, {
      error: `Max 2 profils actifs autorisés. ${profilsActifs.length} profils actifs détectés.`,
    });
  }

  const extracted = await extractTask(content, profilsActifs, contexteLocal(userRes.Item?.timezone));

  const taskId = clientTaskId || uuidv4();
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
    ...(TASK_SOURCES.has(source) ? { source } : {}),
  };

  try {
    await ddb.send(new PutCommand({
      TableName: TABLE_TASKS,
      Item: task,
      ...(clientTaskId ? { ConditionExpression: 'attribute_not_exists(taskId)' } : {}),
    }));
  } catch (e) {
    // Deux renvois simultanés de la même tâche : le premier a gagné.
    if (e.name !== 'ConditionalCheckFailedException') throw e;
    const existing = await ddb.send(new GetCommand({ TableName: TABLE_TASKS, Key: { userId, taskId } }));
    return taskResponse(existing.Item || task);
  }

  await touchTasksUpdatedAt(userId);
  return taskResponse(task);
};
