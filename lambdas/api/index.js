'use strict';

const jwt = require('jsonwebtoken');
const { DynamoDBClient }                                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, GetCommand, UpdateCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand }                                 = require('@aws-sdk/client-lambda');

const REGION           = process.env.DYNAMODB_REGION       || 'us-east-1';
const TABLE_TASKS      = process.env.TABLE_TASKS           || 'discipline_tasks';
const TABLE_SIGNAUX    = process.env.TABLE_SIGNAUX         || 'discipline_signaux_soir';
const TABLE_USERS      = process.env.TABLE_USERS           || 'discipline_users';
const TABLE_PROFILS    = process.env.TABLE_PROFILS         || 'discipline_profils';
const JWT_SECRET       = process.env.DISCIPLINE_JWT_SECRET;
const SOIR_LAMBDA_NAME = process.env.SOIR_LAMBDA_NAME     || 'discipline-pilotage-soir';
const MAX_PROFILS_ACTIFS = 2;

const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const lambda = new LambdaClient({ region: REGION });

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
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

function getTodayDate() {
  return new Date().toISOString().slice(0, 10);
}

// ─── GET /tasks ───────────────────────────────────────────────────────────────

async function handleGetTasks(event, userId) {
  const qs       = event.queryStringParameters || {};
  const search   = (qs.search || '').toLowerCase().trim();
  const statut   = qs.statut || null; // 'en_cours' | 'complete' | null (all)
  const limit    = Math.min(parseInt(qs.limit || '50', 10), 100);
  const cursor   = qs.cursor ? JSON.parse(Buffer.from(qs.cursor, 'base64').toString()) : undefined;

  const queryParams = {
    TableName: TABLE_TASKS,
    IndexName: 'userId-createdAt-index',
    KeyConditionExpression: 'userId = :uid',
    ExpressionAttributeValues: { ':uid': userId },
    ScanIndexForward: false, // newest first
    Limit: limit,
    ExclusiveStartKey: cursor,
  };

  if (statut) {
    queryParams.FilterExpression = '#s = :statut';
    queryParams.ExpressionAttributeNames = { '#s': 'statut' };
    queryParams.ExpressionAttributeValues[':statut'] = statut;
  }

  const res   = await ddb.send(new QueryCommand(queryParams));
  let   items = res.Items || [];

  // Simple in-memory search on content (full-text)
  if (search) {
    items = items.filter(t => t.content?.toLowerCase().includes(search));
  }

  const nextCursor = res.LastEvaluatedKey
    ? Buffer.from(JSON.stringify(res.LastEvaluatedKey)).toString('base64')
    : null;

  return respond(200, { tasks: items, cursor: nextCursor });
}

// ─── PATCH /tasks/:taskId ─────────────────────────────────────────────────────

async function handlePatchTask(event, userId) {
  const path = event.path || event.rawPath || ''; const taskId = path.split('/').filter(Boolean).pop();
  if (!taskId) return respond(400, { error: 'taskId requis' });

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { statut } = body;
  if (!statut || !['en_cours', 'complete'].includes(statut)) {
    return respond(400, { error: 'statut doit être "en_cours" ou "complete"' });
  }

  const dateCompletion = statut === 'complete' ? new Date().toISOString() : null;

  await ddb.send(new UpdateCommand({
    TableName: TABLE_TASKS,
    Key: { userId, taskId },
    UpdateExpression: 'SET #s = :statut, dateCompletion = :dc',
    ConditionExpression: 'userId = :uid',
    ExpressionAttributeNames: { '#s': 'statut' },
    ExpressionAttributeValues: { ':statut': statut, ':dc': dateCompletion, ':uid': userId },
  }));

  return respond(200, { success: true, taskId, statut, dateCompletion });
}

// ─── GET /priorities/today ────────────────────────────────────────────────────

async function handleGetPrioritiesToday(userId) {
  const today = getTodayDate();

  const res = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
  }));

  if (!res.Item) {
    return respond(200, { date: today, signaux: [], empty: true });
  }

  return respond(200, {
    date:            res.Item.date,
    signaux:         res.Item.signaux || [],
    genereA:         res.Item.createdAt,
    recalculeManuel: res.Item.recalculeManuel || false,
  });
}

// ─── POST /priorities/recalculate ─────────────────────────────────────────────

async function handleRecalculate(userId) {
  // Invoke the pilotage-soir Lambda synchronously for this user
  const payload = JSON.stringify({ userId });

  const res = await lambda.send(new InvokeCommand({
    FunctionName:   SOIR_LAMBDA_NAME,
    InvocationType: 'RequestResponse',
    Payload:        Buffer.from(payload),
  }));

  const resultStr = Buffer.from(res.Payload).toString();
  let   result;
  try { result = JSON.parse(resultStr); } catch { result = {}; }

  if (res.FunctionError) {
    return respond(500, { error: 'Erreur lors du recalcul', detail: result });
  }

  // Mark as manually recalculated
  const today = getTodayDate();
  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
    UpdateExpression: 'SET recalculeManuel = :t',
    ExpressionAttributeValues: { ':t': true },
  }));

  return respond(200, { success: true, signaux: result.signaux || [] });
}

// ─── POST /push/register ──────────────────────────────────────────────────────

async function handlePushRegister(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { expoPushToken, timezone } = body;
  if (!expoPushToken) return respond(400, { error: 'expoPushToken requis' });

  const updateExpr   = ['SET expoPushToken = :pt'];
  const exprValues   = { ':pt': expoPushToken };

  if (timezone) {
    updateExpr.push('timezone = :tz');
    exprValues[':tz'] = timezone;
  }

  await ddb.send(new UpdateCommand({
    TableName: TABLE_USERS,
    Key: { userId },
    UpdateExpression: updateExpr.join(', '),
    ExpressionAttributeValues: exprValues,
  }));

  return respond(200, { success: true });
}

// ─── Profils ──────────────────────────────────────────────────────────────────

function slugify(nom) {
  return nom
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

async function getProfils(userId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_PROFILS,
    KeyConditionExpression: 'userId = :uid',
    ExpressionAttributeValues: { ':uid': userId },
  }));
  return res.Items || [];
}

// ─── GET /profils ─────────────────────────────────────────────────────────────

async function handleGetProfils(userId) {
  const profils = await getProfils(userId);
  profils.sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99));
  return respond(200, { profils });
}

// ─── POST /profils ────────────────────────────────────────────────────────────

async function handleCreateProfils(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { profils: nouveaux } = body;
  if (!Array.isArray(nouveaux) || nouveaux.length === 0) {
    return respond(400, { error: 'profils (tableau non vide) requis' });
  }
  if (nouveaux.some(p => !p || !String(p.nom || '').trim())) {
    return respond(400, { error: 'Chaque profil doit avoir un "nom" non vide' });
  }

  const existants     = await getProfils(userId);
  const existantsActifs = existants.filter(p => p.actif);

  if (existantsActifs.length + nouveaux.length > MAX_PROFILS_ACTIFS) {
    return respond(400, {
      error: `Max ${MAX_PROFILS_ACTIFS} profils actifs autorisés. ${existantsActifs.length} déjà actif(s), ${nouveaux.length} demandé(s).`,
    });
  }

  let nextPriorite = existantsActifs.reduce((max, p) => Math.max(max, p.priorite || 0), 0) + 1;
  const now = new Date().toISOString();

  const items = nouveaux.map(p => {
    const nom      = String(p.nom).trim();
    const profilId = (p.profilId && String(p.profilId).trim()) || slugify(nom) || `profil_${Date.now()}`;
    return {
      userId,
      profilId,
      nom,
      objectifEmotionnel: nom,
      actif:          true,
      nonNegociables: [],
      priorite:       nextPriorite++,
      createdAt:      now,
    };
  });

  for (const item of items) {
    await ddb.send(new PutCommand({ TableName: TABLE_PROFILS, Item: item }));
  }

  return respond(200, { success: true, profils: items });
}

// ─── PATCH /profils/:profilId ─────────────────────────────────────────────────

async function handlePatchProfil(event, userId) {
  const path     = event.path || event.rawPath || '';
  const profilId = path.split('/').filter(Boolean).pop();
  if (!profilId) return respond(400, { error: 'profilId requis' });

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { actif } = body;
  if (typeof actif !== 'boolean') {
    return respond(400, { error: 'actif (booléen) requis' });
  }

  if (actif) {
    const existants = await getProfils(userId);
    const actifsAutres = existants.filter(p => p.actif && p.profilId !== profilId);
    if (actifsAutres.length >= MAX_PROFILS_ACTIFS) {
      return respond(400, { error: `Max ${MAX_PROFILS_ACTIFS} profils actifs autorisés.` });
    }
  }

  await ddb.send(new UpdateCommand({
    TableName: TABLE_PROFILS,
    Key: { userId, profilId },
    ConditionExpression: 'userId = :uid',
    UpdateExpression: 'SET actif = :a',
    ExpressionAttributeValues: { ':a': actif, ':uid': userId },
  }));

  return respond(200, { success: true, profilId, actif });
}

// ─── Router ───────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  if ((event.httpMethod || event.requestContext?.http?.method) === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  const claims = verifyJwt(event);
  if (!claims) return respond(401, { error: 'Token JWT invalide ou manquant' });

  const { userId } = claims;
  const method     = event.httpMethod || event.requestContext?.http?.method || 'GET';
  const path       = event.path || event.rawPath || '';

  if (method === 'GET'  && path.endsWith('/tasks'))                  return handleGetTasks(event, userId);
  if (method === 'PATCH' && path.match(/\/tasks\/[^/]+$/))           return handlePatchTask(event, userId);
  if (method === 'GET'  && path.endsWith('/priorities/today'))       return handleGetPrioritiesToday(userId);
  if (method === 'POST' && path.endsWith('/priorities/recalculate')) return handleRecalculate(userId);
  if (method === 'POST' && path.endsWith('/push/register'))          return handlePushRegister(event, userId);
  if (method === 'GET'  && path.endsWith('/profils'))                return handleGetProfils(userId);
  if (method === 'POST' && path.endsWith('/profils'))                return handleCreateProfils(event, userId);
  if (method === 'PATCH' && path.match(/\/profils\/[^/]+$/))         return handlePatchProfil(event, userId);

  return respond(404, { error: 'Route non trouvée' });
};
