'use strict';

const jwt = require('jsonwebtoken');
const { DynamoDBClient }                                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, GetCommand, UpdateCommand, PutCommand, DeleteCommand, ScanCommand, BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand }                                 = require('@aws-sdk/client-lambda');
const { v4: uuidv4 }                                                  = require('uuid');
// Same code as lambdas/pilotage-soir/generateSuggestions.js — duplicated
// on purpose, each Lambda is deployed as an independent zip (see expo-push.js
// for the same pattern between push-morning/push-evening).
const { generateSuggestions }                                         = require('./generateSuggestions');
const { isPremium, premiumView }                                      = require('./premium');
const { createGoals, ONBOARDING_STEPS, TABLE_CLARIFICATIONS }          = require('./goals');
const { contexteLocal }                                               = require('./goalContext');
const i18n                                                            = require('./i18n');
const tz                                                              = require('./timezone');

const REGION            = process.env.DYNAMODB_REGION       || 'us-east-1';
const TABLE_TASKS       = process.env.TABLE_TASKS           || 'discipline_tasks';
const TABLE_SIGNAUX     = process.env.TABLE_SIGNAUX         || 'discipline_signaux_soir';
const TABLE_USERS       = process.env.TABLE_USERS           || 'discipline_users';
const TABLE_PROFILS     = process.env.TABLE_PROFILS         || 'discipline_profils';
const TABLE_SUGGESTIONS = process.env.TABLE_SUGGESTIONS     || 'discipline_task_suggestions';
const TABLE_CERCLE_EVENTS = process.env.TABLE_CERCLE_EVENTS || 'discipline_cercle_events';
const TABLE_CONFIRM_TOKENS = process.env.TABLE_CONFIRM_TOKENS || 'discipline_confirm_tokens';
const TABLE_MAGIC_TOKENS   = process.env.TABLE_MAGIC_TOKENS   || 'discipline_magic_tokens';
const CERCLE_EVENTS_LIMIT = 20;
const JWT_SECRET        = process.env.DISCIPLINE_JWT_SECRET;
const SOIR_LAMBDA_NAME  = process.env.SOIR_LAMBDA_NAME     || 'discipline-pilotage-soir';

const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const lambda = new LambdaClient({ region: REGION });

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept-Language',
};

// 1.6.0 : langue de la requête en cours (en-tête Accept-Language de l'app).
// Une instance Lambda traite une requête à la fois : la variable est remise
// à zéro à chaque appel du handler. Sans en-tête (apps 1.5.x) : français.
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

const DEFAULT_TIMEZONE = 'America/Montreal';

// Same convention as lambdas/pilotage-soir/index.js and lambdas/push-morning/index.js.
function getLocalDateString(timezone, dayOffset = 0) {
  try {
    const target = new Date(Date.now() + dayOffset * 86400 * 1000);
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(target); // YYYY-MM-DD
  } catch {
    return new Date(Date.now() + dayOffset * 86400 * 1000).toISOString().slice(0, 10);
  }
}

// Fuseau et langue de l'utilisateur, pour les prompts (suggestions, entretien).
async function getUserPromptContext(userId) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  return { timezone: res.Item?.timezone || DEFAULT_TIMEZONE, language: i18n.userLanguage(res.Item) };
}

async function getUserTimezone(userId) {
  const res = await ddb.send(new GetCommand({
    TableName: TABLE_USERS,
    Key: { userId },
  }));
  return res.Item?.timezone || DEFAULT_TIMEZONE;
}

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

const DEFAULT_HEURE_NOTIF_MATIN         = '08:00';
const DEFAULT_HEURE_NOTIF_SOIR          = '21:00';
const DEFAULT_HEURE_NOTIF_CONFIRMATION  = '18:00';
const DEFAULT_HEURE_RAPPEL_SIGNAL       = '12:00';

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

  // 1.5.0 : en plus du statut, le texte, l'échéance et la réalisation liée
  // sont modifiables (toutes les tâches, y compris celles de l'onboarding).
  const { statut, content, deadline, profilLie } = body;
  if (statut !== undefined && !['en_cours', 'complete'].includes(statut)) {
    return respond(400, { error: 'statut doit être "en_cours" ou "complete"' });
  }
  if (content !== undefined && !(typeof content === 'string' && content.trim().length > 0 && content.length <= 500)) {
    return respond(400, { error: 'content doit être une chaîne non vide (500 caractères maximum)' });
  }
  if (deadline !== undefined && deadline !== null && !(typeof deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(deadline))) {
    return respond(400, { error: 'deadline doit être AAAA-MM-JJ ou null' });
  }
  if (profilLie !== undefined && profilLie !== null && typeof profilLie !== 'string') {
    return respond(400, { error: 'profilLie doit être un identifiant de réalisation ou null' });
  }
  if (statut === undefined && content === undefined && deadline === undefined && profilLie === undefined) {
    return respond(400, { error: 'statut, content, deadline ou profilLie requis' });
  }
  if (typeof profilLie === 'string') {
    const p = await ddb.send(new GetCommand({ TableName: TABLE_PROFILS, Key: { userId, profilId: profilLie } }));
    if (!p.Item) return respond(400, { error: 'Réalisation inconnue' });
  }
  // Nouvelle échéance : jamais dans le passé (une échéance passée inchangée reste acceptée).
  if (typeof deadline === 'string' && deadline < getLocalDateString(await getUserTimezone(userId))) {
    const current = await ddb.send(new GetCommand({ TableName: TABLE_TASKS, Key: { userId, taskId } }));
    if ((current.Item?.deadline || '').slice(0, 10) !== deadline) {
      return respond(400, { error: 'Échéance déjà passée', code: 'deadline_passee' });
    }
  }

  const set = [];
  const names = { '#s': 'statut' };
  const values = { ':uid': userId };
  let dateCompletion;
  if (statut !== undefined) {
    dateCompletion = statut === 'complete' ? new Date().toISOString() : null;
    set.push('#s = :statut', 'dateCompletion = :dc');
    Object.assign(values, { ':statut': statut, ':dc': dateCompletion });
    // Clearing reconduire on completion stops the task from being forced
    // back as a top-priority signal on a later reactivation (see
    // lambdas/pilotage-soir/index.js getActiveTasks / computeSignaux.js).
    if (statut === 'complete') { set.push('reconduire = :false'); values[':false'] = false; }
  }
  if (content !== undefined)   { set.push('#c = :content'); names['#c'] = 'content'; values[':content'] = content.trim(); }
  if (deadline !== undefined)  { set.push('deadline = :deadline'); values[':deadline'] = deadline; }
  if (profilLie !== undefined) { set.push('profilLie = :pl'); values[':pl'] = profilLie; }

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_TASKS,
      Key: { userId, taskId },
      UpdateExpression: `SET ${set.join(', ')}`,
      ConditionExpression: 'userId = :uid',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') return respond(404, { error: 'Tâche introuvable' });
    throw e;
  }

  if (statut === 'complete') {
    await removeFromTodaySignaux(userId, taskId).catch(e => {
      console.error('removeFromTodaySignaux error:', e);
    });
  }
  // Tâche modifiée présente dans les priorités du jour ou de demain : la carte suit.
  if (content !== undefined || profilLie !== undefined) {
    const timezone = await getUserTimezone(userId);
    for (const dayOffset of [0, 1]) {
      await updateInSignaux(userId, getLocalDateString(timezone, dayOffset), taskId, {
        ...(content !== undefined ? { content: content.trim() } : {}),
        ...(profilLie !== undefined ? { profilLie } : {}),
      }).catch(e => console.error('updateInSignaux error:', e));
    }
  }
  await touchTasksUpdatedAt(userId);

  return respond(200, {
    success: true, taskId,
    ...(statut !== undefined ? { statut, dateCompletion } : {}),
    ...(content !== undefined ? { content: content.trim() } : {}),
    ...(deadline !== undefined ? { deadline } : {}),
    ...(profilLie !== undefined ? { profilLie } : {}),
  });
}

async function updateInSignaux(userId, date, taskId, patch) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_SIGNAUX, Key: { userId, date } }));
  if (!res.Item) return;
  const apply = list => (Array.isArray(list) ? list.map(s => (s.taskId === taskId ? { ...s, ...patch } : s)) : list);
  const signaux = apply(res.Item.signaux);
  if (JSON.stringify(signaux) === JSON.stringify(res.Item.signaux)) return;
  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date },
    UpdateExpression: 'SET signaux = :s, signauxInitiaux = :i',
    ExpressionAttributeValues: { ':s': signaux, ':i': apply(res.Item.signauxInitiaux || res.Item.signaux) },
  }));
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

// ─── DELETE /tasks/:taskId ────────────────────────────────────────────────────
// Tâche capturée par erreur (rituel). Retirée aussi des priorités du jour et
// de demain pour ne pas laisser une carte orpheline.

async function handleDeleteTask(event, userId) {
  const path   = event.path || event.rawPath || '';
  const taskId = path.split('/').filter(Boolean).pop();
  if (!taskId) return respond(400, { error: 'taskId requis' });

  try {
    await ddb.send(new DeleteCommand({
      TableName: TABLE_TASKS,
      Key: { userId, taskId },
      ConditionExpression: 'attribute_exists(taskId)',
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') return respond(404, { error: 'Tâche introuvable' });
    throw e;
  }

  const timezone = await getUserTimezone(userId);
  for (const dayOffset of [0, 1]) {
    await removeFromSignaux(userId, getLocalDateString(timezone, dayOffset), taskId).catch(e => {
      console.error('removeFromSignaux error:', e);
    });
  }
  await touchTasksUpdatedAt(userId);

  return respond(200, { success: true, taskId });
}

// A completed task must disappear from "Priorités du jour" right away —
// GET /priorities/today otherwise serves the frozen nightly snapshot
// as-is, so a task completed during the day would keep showing until
// the next nightly pilotage-soir run.
async function removeFromTodaySignaux(userId, taskId) {
  const timezone = await getUserTimezone(userId);
  return removeFromSignaux(userId, getLocalDateString(timezone), taskId);
}

async function removeFromSignaux(userId, today, taskId) {
  const res = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
  }));
  if (!res.Item || !Array.isArray(res.Item.signaux)) return;

  const filtered = res.Item.signaux.filter(s => s.taskId !== taskId);
  if (filtered.length === res.Item.signaux.length) return;

  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
    UpdateExpression: 'SET signaux = :signaux',
    ExpressionAttributeValues: { ':signaux': filtered },
  }));
}

// ─── GET /priorities/today ────────────────────────────────────────────────────

async function handleGetPrioritiesToday(userId) {
  const timezone = await getUserTimezone(userId);
  const today    = getLocalDateString(timezone);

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
  // Invoke the pilotage-soir Lambda synchronously for this user, targeting
  // today (dayOffset: 0) rather than its default "tomorrow" target.
  const payload = JSON.stringify({ userId, dayOffset: 0, source: 'manuel' });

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

  // pilotage-soir already persisted the item under { userId, date: result.date }
  // (today, since we passed dayOffset: 0) — just flag it as manually recalculated.
  if (result.date && !result.empty) {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId, date: result.date },
      UpdateExpression: 'SET recalculeManuel = :t',
      ExpressionAttributeValues: { ':t': true },
    }));
  }

  await goals.recordRecalcul(userId).catch(e => console.error('recordRecalcul error:', e.name));
  return respond(200, { success: true, signaux: result.signaux || [] });
}

// ─── POST /push/register ──────────────────────────────────────────────────────

const MAX_PUSH_TOKENS = 5;
const PUSH_PLATFORMS  = new Set(['ios', 'android']);

// pushTokens : { [expoPushToken]: { platform, updatedAt } }, un jeton par
// appareil (iPhone + Android). expoPushToken reste écrit (dernier appareil)
// pour les Lambdas et les versions de l'app antérieures à la 1.3.
async function handlePushRegister(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { expoPushToken, timezone, platform } = body;
  if (!expoPushToken || typeof expoPushToken !== 'string') return respond(400, { error: 'expoPushToken requis' });

  const user = await getUserItem(userId);
  // Un JWT encore valide après suppression du compte ne doit pas recréer une
  // ligne utilisateur fantôme.
  if (!user) return respond(404, { error: 'Utilisateur introuvable' });

  const tokens = { ...(user.pushTokens || {}) };
  if (user.expoPushToken && !tokens[user.expoPushToken]) {
    tokens[user.expoPushToken] = { platform: 'unknown', updatedAt: '1970-01-01T00:00:00.000Z' };
  }
  tokens[expoPushToken] = {
    platform:  PUSH_PLATFORMS.has(platform) ? platform : 'unknown',
    updatedAt: new Date().toISOString(),
  };
  const kept = Object.fromEntries(
    Object.entries(tokens)
      .sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
      .slice(0, MAX_PUSH_TOKENS)
  );

  // `timezone` est ignoré : jusqu'à la 1.5.0, l'app renvoie ici le fuseau
  // reçu du serveur à la connexion (jamais celui de l'appareil), ce qui
  // écrasait chaque correction. Le fuseau se met à jour par PUT /users/me/timezone.
  void timezone;
  const updateExpr = ['SET expoPushToken = :pt', 'pushTokens = :tokens'];
  const exprNames  = { '#uid': 'userId' };
  const exprValues = { ':pt': expoPushToken, ':tokens': kept };

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId },
      UpdateExpression: updateExpr.join(', '),
      ConditionExpression: 'attribute_exists(#uid)',
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprValues,
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return respond(404, { error: 'Utilisateur introuvable' });
    }
    throw e;
  }

  return respond(200, { success: true });
}

// ─── POST /push/unregister ────────────────────────────────────────────────────
// Appelée à la déconnexion : ce téléphone ne doit plus recevoir de rappels.
// Body { expoPushToken } : retire ce seul appareil. Sans jeton (app < 1.3) :
// retire tous les appareils, comme avant.

async function handlePushUnregister(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    body = {};
  }
  const token = typeof body.expoPushToken === 'string' ? body.expoPushToken : null;

  if (!token) {
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS,
        Key: { userId },
        UpdateExpression: 'REMOVE expoPushToken, pushTokens',
        ConditionExpression: 'attribute_exists(userId)',
      }));
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e;
    }
    return respond(200, { success: true });
  }

  const user = await getUserItem(userId);
  if (!user) return respond(200, { success: true });

  const tokens = { ...(user.pushTokens || {}) };
  delete tokens[token];
  const remaining = Object.entries(tokens).sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt));
  const nextMain  = user.expoPushToken === token ? (remaining[0]?.[0] ?? null) : user.expoPushToken;

  const set = ['pushTokens = :tokens'];
  const values = { ':tokens': tokens };
  let remove = '';
  if (nextMain) { set.push('expoPushToken = :pt'); values[':pt'] = nextMain; }
  else remove = ' REMOVE expoPushToken';

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId },
      UpdateExpression: `SET ${set.join(', ')}${remove}`,
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: values,
    }));
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
  }
  return respond(200, { success: true });
}

// ─── DELETE /users/me ─────────────────────────────────────────────────────────
// Suppression complète du compte (exigence App Store 5.1.1(v) / Google Play).
// La ligne discipline_users est supprimée en DERNIER : en cas d'échec partiel,
// l'app peut relancer l'appel (le JWT reste valide, l'opération est idempotente).
// Aucun schedule EventBridge par utilisateur : les rappels sont des règles
// globales qui scannent discipline_users, supprimer la ligne suffit.

const BATCH_SIZE        = 25;
const BATCH_MAX_RETRIES = 5;

async function batchDelete(tableName, keys) {
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    let requests = keys.slice(i, i + BATCH_SIZE).map(Key => ({ DeleteRequest: { Key } }));
    for (let attempt = 0; requests.length > 0; attempt++) {
      if (attempt > BATCH_MAX_RETRIES) {
        throw new Error(`BatchWrite ${tableName} : ${requests.length} suppression(s) non traitée(s)`);
      }
      if (attempt > 0) await new Promise(r => setTimeout(r, 100 * 2 ** attempt));
      const res = await ddb.send(new BatchWriteCommand({ RequestItems: { [tableName]: requests } }));
      requests = res.UnprocessedItems?.[tableName] || [];
    }
  }
  return keys.length;
}

async function queryAllKeys(tableName, userId, sortKey) {
  const keys = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'userId = :uid',
      ExpressionAttributeValues: { ':uid': userId },
      ProjectionExpression: '#pk, #sk',
      ExpressionAttributeNames: { '#pk': 'userId', '#sk': sortKey },
      ExclusiveStartKey,
    }));
    for (const item of res.Items || []) keys.push({ userId: item.userId, [sortKey]: item[sortKey] });
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return keys;
}

async function scanAllKeys(tableName, attr, value) {
  const keys = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new ScanCommand({
      TableName: tableName,
      FilterExpression: '#a = :v',
      ExpressionAttributeNames: { '#a': attr, '#t': 'token' },
      ExpressionAttributeValues: { ':v': value },
      ProjectionExpression: '#t',
      ExclusiveStartKey,
    }));
    for (const item of res.Items || []) keys.push({ token: item.token });
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return keys;
}

// Effacement RGPD chez RevenueCat (n'annule PAS l'abonnement store).
// Optionnel : ignoré tant que REVENUECAT_SECRET_API_KEY n'est pas configurée.
async function deleteRevenueCatSubscriber(userId) {
  const key = process.env.REVENUECAT_SECRET_API_KEY;
  if (!key) return 'skipped';
  try {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok && res.status !== 404) {
      console.error(JSON.stringify({ type: 'revenuecat_delete_failed', userId, status: res.status }));
      return 'failed';
    }
    return 'deleted';
  } catch (e) {
    console.error(JSON.stringify({ type: 'revenuecat_delete_failed', userId, error: e.message }));
    return 'failed';
  }
}

async function handleDeleteMe(userId) {
  const userRes = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  const email   = userRes.Item?.email || null;

  const deleted = {};
  deleted.tasks       = await batchDelete(TABLE_TASKS,       await queryAllKeys(TABLE_TASKS,       userId, 'taskId'));
  deleted.profils     = await batchDelete(TABLE_PROFILS,     await queryAllKeys(TABLE_PROFILS,     userId, 'profilId'));
  deleted.signaux     = await batchDelete(TABLE_SIGNAUX,     await queryAllKeys(TABLE_SIGNAUX,     userId, 'date'));
  deleted.suggestions = await batchDelete(TABLE_SUGGESTIONS, await queryAllKeys(TABLE_SUGGESTIONS, userId, 'suggestionId'));
  deleted.clarifications = await batchDelete(TABLE_CLARIFICATIONS, await queryAllKeys(TABLE_CLARIFICATIONS, userId, 'clarificationId'));
  deleted.confirmTokens = await batchDelete(TABLE_CONFIRM_TOKENS, await scanAllKeys(TABLE_CONFIRM_TOKENS, 'userId', userId));
  deleted.magicTokens   = email
    ? await batchDelete(TABLE_MAGIC_TOKENS, await scanAllKeys(TABLE_MAGIC_TOKENS, 'email', email))
    : 0;
  deleted.revenuecat  = await deleteRevenueCatSubscriber(userId);

  await ddb.send(new DeleteCommand({ TableName: TABLE_USERS, Key: { userId } }));
  deleted.user = userRes.Item ? 1 : 0;

  console.log(JSON.stringify({ type: 'account_deleted', userId, deleted, ts: new Date().toISOString() }));
  return respond(200, { success: true, deleted });
}

// ─── GET /users/me ─────────────────────────────────────────────────────────────

// Activité (stats des codes partenaires : « encore actifs », J7) : au plus une
// écriture par jour (UTC). Un échec n'empêche jamais la réponse.
async function touchLastSeen(user) {
  const nowIso = new Date().toISOString();
  const today  = nowIso.slice(0, 10);
  if (typeof user.lastSeenAt === 'string' && user.lastSeenAt >= today) return;
  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId: user.userId },
      UpdateExpression: 'SET lastSeenAt = :now',
      ConditionExpression: 'attribute_exists(userId) AND (attribute_not_exists(lastSeenAt) OR lastSeenAt < :today)',
      ExpressionAttributeValues: { ':now': nowIso, ':today': today },
    }));
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') {
      console.error(JSON.stringify({ type: 'last_seen_update_failed', userId: user.userId, error: e.message }));
    }
  }
}

async function handleGetMe(userId) {
  const res = await ddb.send(new GetCommand({
    TableName: TABLE_USERS,
    Key: { userId },
  }));

  if (!res.Item) return respond(404, { error: 'Utilisateur introuvable' });

  const user = res.Item;
  await touchLastSeen(user);
  return respond(200, {
    userId:                 user.userId,
    email:                  user.email,
    prenom:                 user.prenom,
    timezone:               user.timezone,
    // 1.5.1 — absent = détecté automatiquement (comptes antérieurs).
    timezoneSource:         user.timezoneSource === 'manual' ? 'manual' : 'auto',
    // 1.6.0 — absent = français (comptes antérieurs).
    language:               i18n.userLanguage(user),
    heureNotifMatin:        user.heureNotifMatin        || DEFAULT_HEURE_NOTIF_MATIN,
    heureNotifSoir:         user.heureNotifSoir         || DEFAULT_HEURE_NOTIF_SOIR,
    heureNotifConfirmation: user.heureNotifConfirmation || DEFAULT_HEURE_NOTIF_CONFIRMATION,
    heureRappelSignal:      user.heureRappelSignal      || DEFAULT_HEURE_RAPPEL_SIGNAL,
    phoneNumber:            user.phoneNumber            || null,
    notifMatinActive:        user.notifMatinActive        !== false,
    notifMidiActive:         user.notifMidiActive         !== false,
    notifSoirActive:         user.notifSoirActive         !== false,
    notifConfirmationActive: user.notifConfirmationActive !== false,
    // 1.5.0 — absent = onboarding terminé (comptes antérieurs).
    onboardingStep:          ONBOARDING_STEPS.includes(user.onboardingStep) ? user.onboardingStep : 'termine',
    jourRevue:               Number.isInteger(user.jourRevue) ? user.jourRevue : 0,
    premium:                 premiumView(user),
  });
}

// ─── PUT /users/me/timezone (1.5.1) ─────────────────────────────────────────────
// Body { timezone, source: 'auto' | 'manual', reset? }.
// - source auto : fuseau de l'appareil, envoyé par l'app au démarrage et après
//   la connexion. Jamais appliqué sur un fuseau choisi à la main, sauf reset
//   (« Revenir à la détection automatique »).
// - source manual : choix dans les Réglages, toujours appliqué.
// Les rappels se recalculent d'eux-mêmes (voir timezone.js).

async function handlePutTimezone(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }
  const { source, reset } = body;
  const timezone = tz.canonicalTimezone(body.timezone);
  if (!timezone) return respond(400, { error: 'timezone : fuseau IANA requis (ex. Europe/Paris)' });
  if (source !== 'auto' && source !== 'manual') return respond(400, { error: "source : 'auto' ou 'manual'" });

  const user = await getUserItem(userId);
  if (!user) return respond(404, { error: 'Utilisateur introuvable' });

  const force = source === 'manual' || reset === true;
  if (!force && !tz.shouldApplyDeviceTimezone(user, timezone)) {
    return respond(200, { timezone: user.timezone, timezoneSource: user.timezoneSource === 'manual' ? 'manual' : 'auto', changed: false });
  }
  const res = await tz.applyTimezone(ddb, TABLE_USERS, userId, timezone, source, { onlyIfNotManual: !force });
  if (!res.changed) {
    const now = await getUserItem(userId);
    return respond(200, { timezone: now?.timezone, timezoneSource: now?.timezoneSource === 'manual' ? 'manual' : 'auto', changed: false });
  }
  if (res.previous !== timezone) {
    console.log(JSON.stringify({ type: 'timezone_changed', userId, from: res.previous, to: timezone, source, reset: reset === true, ts: new Date().toISOString() }));
  }
  return respond(200, { timezone, timezoneSource: source, changed: res.previous !== timezone });
}

// ─── PATCH /users/me ────────────────────────────────────────────────────────────

async function handlePatchMe(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const {
    heureNotifMatin, heureNotifSoir, heureNotifConfirmation, heureRappelSignal, phoneNumber,
    notifMatinActive, notifMidiActive, notifSoirActive, notifConfirmationActive,
    onboardingStep, jourRevue, language,
  } = body;

  if (language !== undefined && !i18n.LANGUAGES.includes(language)) {
    return respond(400, { error: `language : ${i18n.LANGUAGES.join(', ')}`, code: 'invalid_language' });
  }

  if (onboardingStep !== undefined && !ONBOARDING_STEPS.includes(onboardingStep)) {
    return respond(400, { error: `onboardingStep : ${ONBOARDING_STEPS.join(', ')}` });
  }
  if (jourRevue !== undefined && !(Number.isInteger(jourRevue) && jourRevue >= 0 && jourRevue <= 6)) {
    return respond(400, { error: 'jourRevue doit être un entier de 0 (dimanche) à 6' });
  }

  for (const [key, val] of Object.entries({ heureNotifMatin, heureNotifSoir, heureNotifConfirmation, heureRappelSignal })) {
    if (val !== undefined && !HHMM_RE.test(val)) {
      return respond(400, { error: `${key} doit être au format "HH:mm"` });
    }
  }
  if (phoneNumber !== undefined && phoneNumber !== null && !E164_RE.test(phoneNumber)) {
    return respond(400, { error: 'phoneNumber doit être au format E.164 (ex: +15145551234)' });
  }
  for (const [key, val] of Object.entries({ notifMatinActive, notifMidiActive, notifSoirActive, notifConfirmationActive })) {
    if (val !== undefined && typeof val !== 'boolean') {
      return respond(400, { error: `${key} doit être un booléen` });
    }
  }

  const fields = {
    heureNotifMatin, heureNotifSoir, heureNotifConfirmation, heureRappelSignal, phoneNumber,
    notifMatinActive, notifMidiActive, notifSoirActive, notifConfirmationActive,
    onboardingStep, jourRevue, language,
    ...(onboardingStep === 'termine' ? { onboardingCompletedAt: new Date().toISOString() } : {}),
  };
  const setExpr = [];
  const exprValues = {};

  for (const [key, val] of Object.entries(fields)) {
    if (val === undefined) continue;
    setExpr.push(`${key} = :${key}`);
    exprValues[`:${key}`] = val;
  }

  if (setExpr.length === 0) {
    return respond(400, { error: 'Aucun champ à mettre à jour' });
  }

  await ddb.send(new UpdateCommand({
    TableName: TABLE_USERS,
    Key: { userId },
    UpdateExpression: `SET ${setExpr.join(', ')}`,
    ExpressionAttributeValues: exprValues,
  }));

  return handleGetMe(userId);
}

// ─── POST /priorities/confirm ───────────────────────────────────────────────────

async function handleConfirmPriorities(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { totalSignaux, completes } = body;
  if (!Number.isInteger(totalSignaux) || !Number.isInteger(completes)) {
    return respond(400, { error: 'totalSignaux et completes (entiers) requis' });
  }

  // Same date basis as GET /priorities/today (getLocalDateString), so the
  // confirmation is written on the exact signaux item the user just saw.
  const timezone = await getUserTimezone(userId);
  const date     = getLocalDateString(timezone);

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId, date },
      ConditionExpression: 'attribute_exists(userId)',
      UpdateExpression: 'SET confirmationRecue = :c, confirmationDate = :d, confirmationTotal = :t, confirmationCompletes = :n',
      ExpressionAttributeValues: {
        ':c': true,
        ':d': new Date().toISOString(),
        ':t': totalSignaux,
        ':n': completes,
      },
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return respond(404, { error: 'Aucune priorité à confirmer pour aujourd\'hui' });
    }
    throw e;
  }

  return respond(200, { success: true, date, totalSignaux, completes });
}

// ─── Rituel de fin de journée ─────────────────────────────────────────────────
// Entre minuit et RITUEL_BASCULE_HEURE, le rituel porte encore sur la veille :
// le bilan montre la veille et « demain » est le jour civil en cours.

const RITUEL_BASCULE_HEURE = 4;

function getLocalHour(timezone, now = new Date()) {
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hour12: false }).format(now);
    return Number(h) % 24;
  } catch {
    return now.getUTCHours();
  }
}

function rituelDays(timezone) {
  const apresMinuit = getLocalHour(timezone) < RITUEL_BASCULE_HEURE;
  return {
    bilanDate:   getLocalDateString(timezone, apresMinuit ? -1 : 0),
    demainOffset: apresMinuit ? 0 : 1,
  };
}

function localDateOf(iso, timezone) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

async function getAllTasks(userId) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new QueryCommand({
      TableName: TABLE_TASKS,
      KeyConditionExpression: 'userId = :uid',
      ExpressionAttributeValues: { ':uid': userId },
      ExclusiveStartKey,
    }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

function bilanTask(t) {
  return {
    taskId:    t.taskId,
    content:   t.content,
    statut:    t.statut,
    category:  t.category || null,
    profilLie: t.profilLie || null,
  };
}

// GET /rituel/bilan — étape 1 : priorités du jour (y compris celles déjà
// terminées), autres tâches du jour en cours, tâches terminées aujourd'hui.
async function handleGetRituelBilan(userId) {
  const user          = await getUserItem(userId);
  const timezone      = user?.timezone || DEFAULT_TIMEZONE;
  const { bilanDate } = rituelDays(timezone);

  const [sigRes, tasks] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE_SIGNAUX, Key: { userId, date: bilanDate } })),
    getAllTasks(userId),
  ]);
  const item     = sigRes.Item || null;
  const byId     = new Map(tasks.map(t => [t.taskId, t]));
  const initiaux = item ? (item.signauxInitiaux || item.signaux || []) : [];

  const priorites = [];
  const seen = new Set();
  for (const s of initiaux) {
    const t = byId.get(s.taskId);
    if (!t || seen.has(t.taskId)) continue; // tâche supprimée depuis
    seen.add(t.taskId);
    priorites.push({ ...bilanTask(t), signal: s.signal || 'opportunite' });
  }

  const autres = [];
  for (const t of tasks) {
    if (seen.has(t.taskId)) continue;
    const termineeCeJour = t.statut === 'complete' && localDateOf(t.dateCompletion, timezone) === bilanDate;
    const enCoursDuJour  = t.statut === 'en_cours' && (
      (typeof t.deadline === 'string' && t.deadline.slice(0, 10) === bilanDate) ||
      localDateOf(t.createdAt, timezone) === bilanDate
    );
    if (termineeCeJour || enCoursDuJour) autres.push(bilanTask(t));
  }
  autres.sort((a, b) => (byId.get(a.taskId).createdAt || '').localeCompare(byId.get(b.taskId).createdAt || ''));

  // 1.5.0 : le jour de revue (dimanche par défaut), le rituel devient la revue de la semaine.
  const revue = user ? await goals.revueFor(user, bilanDate, tasks, timezone).catch(e => {
    console.error('revueFor error:', e);
    return null;
  }) : null;

  return respond(200, { date: bilanDate, hasSignaux: !!item && initiaux.length > 0, priorites, autres, revue });
}

// POST /rituel/demain — étape 3 : recalcule les priorités du lendemain en
// intégrant les tâches capturées pendant le rituel.
async function handleRituelDemain(userId) {
  const timezone         = await getUserTimezone(userId);
  const { demainOffset } = rituelDays(timezone);

  const res = await lambda.send(new InvokeCommand({
    FunctionName:   SOIR_LAMBDA_NAME,
    InvocationType: 'RequestResponse',
    Payload:        Buffer.from(JSON.stringify({ userId, dayOffset: demainOffset, source: 'rituel' })),
  }));

  let result;
  try { result = JSON.parse(Buffer.from(res.Payload).toString()); } catch { result = {}; }
  if (res.FunctionError) {
    console.error('rituel/demain pilotage-soir error:', result);
    return respond(500, { error: 'Erreur lors du recalcul' });
  }

  return respond(200, {
    date:    result.date || getLocalDateString(timezone, demainOffset),
    signaux: result.signaux || [],
  });
}

// GET /priorities/tomorrow — lecture seule (repli de l'étape 3).
async function handleGetPrioritiesTomorrow(userId) {
  const timezone         = await getUserTimezone(userId);
  const { demainOffset } = rituelDays(timezone);
  const date             = getLocalDateString(timezone, demainOffset);

  const res = await ddb.send(new GetCommand({ TableName: TABLE_SIGNAUX, Key: { userId, date } }));
  if (!res.Item) return respond(200, { date, signaux: [], empty: true });
  return respond(200, { date, signaux: res.Item.signaux || [], genereA: res.Item.createdAt, source: res.Item.source || null });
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
  const profils = (await getProfils(userId)).map(goals.publicProfil);
  profils.sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99));
  return respond(200, { profils });
}

// ─── DELETE /profils/:profilId ─────────────────────────────────────────────────

async function handleDeleteProfil(event, userId) {
  const path     = event.path || event.rawPath || '';
  const profilId = path.split('/').filter(Boolean).pop();
  if (!profilId) return respond(400, { error: 'profilId requis' });

  // discipline_tasks keeps its profilLie field untouched — only the profil
  // item itself is removed here, never the tasks that reference it.
  try {
    await ddb.send(new DeleteCommand({
      TableName: TABLE_PROFILS,
      Key: { userId, profilId },
      ConditionExpression: 'attribute_exists(userId)',
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return respond(404, { error: 'Profil introuvable' });
    }
    throw e;
  }

  return respond(200, { success: true, profilId });
}

// ─── Suggestions de tâches ──────────────────────────────────────────────────────

const HISTORIQUE_SUGGESTIONS_LIMIT = 20;

// Most recently completed tasks for this profil, so the prompt can avoid
// re-suggesting something the user already did.
async function getTachesCompletees(userId, profilId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_TASKS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: 'profilLie = :pid AND #s = :complete',
    ExpressionAttributeNames: { '#s': 'statut' },
    ExpressionAttributeValues: { ':uid': userId, ':pid': profilId, ':complete': 'complete' },
  }));
  return (res.Items || [])
    .sort((a, b) => (b.dateCompletion || '').localeCompare(a.dateCompletion || ''))
    .slice(0, HISTORIQUE_SUGGESTIONS_LIMIT)
    .map(t => t.content);
}

// Most recent suggestions already made for this profil (any statut), so the
// prompt can avoid repeating an equivalent suggestion.
async function getSuggestionsExistantes(userId, profilId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_SUGGESTIONS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: 'profilId = :pid',
    ExpressionAttributeValues: { ':uid': userId, ':pid': profilId },
  }));
  return (res.Items || [])
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, HISTORIQUE_SUGGESTIONS_LIMIT)
    .map(s => s.content);
}

// ─── POST /profils/:profilId/suggestions ───────────────────────────────────────

async function handleGenerateSuggestions(event, userId) {
  const path     = event.path || event.rawPath || '';
  const segments = path.split('/').filter(Boolean);
  const profilId = segments[segments.length - 2]; // .../profils/:profilId/suggestions
  if (!profilId) return respond(400, { error: 'profilId requis' });

  const profilRes = await ddb.send(new GetCommand({
    TableName: TABLE_PROFILS,
    Key: { userId, profilId },
  }));
  if (!profilRes.Item) return respond(404, { error: 'Profil introuvable' });

  const [tachesCompletees, suggestionsExistantes] = await Promise.all([
    getTachesCompletees(userId, profilId),
    getSuggestionsExistantes(userId, profilId),
  ]);

  const { timezone, language } = await getUserPromptContext(userId);
  let suggestions;
  try {
    suggestions = await generateSuggestions(profilRes.Item, tachesCompletees, suggestionsExistantes, contexteLocal(timezone, new Date(), language));
  } catch (e) {
    console.error(`Erreur génération suggestions pour ${userId}/${profilId}:`, e);
    return respond(500, { error: 'Erreur lors de la génération des suggestions' });
  }

  const now   = new Date().toISOString();
  const items = suggestions.map(s => ({
    userId,
    suggestionId: uuidv4(),
    profilId,
    content:      s.content,
    category:     s.category || 'personnel',
    createdAt:    now,
    statut:       'pending',
  }));

  for (const item of items) {
    await ddb.send(new PutCommand({ TableName: TABLE_SUGGESTIONS, Item: item }));
  }

  return respond(200, { success: true, suggestions: items });
}

// ─── GET /suggestions ───────────────────────────────────────────────────────────

async function handleGetSuggestions(userId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_SUGGESTIONS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: '#s = :pending',
    ExpressionAttributeNames: { '#s': 'statut' },
    ExpressionAttributeValues: { ':uid': userId, ':pending': 'pending' },
  }));
  return respond(200, { suggestions: res.Items || [] });
}

// ─── POST /suggestions/:suggestionId/respond ───────────────────────────────────

async function handleRespondSuggestion(event, userId) {
  const path         = event.path || event.rawPath || '';
  const segments     = path.split('/').filter(Boolean);
  const suggestionId = segments[segments.length - 2]; // .../suggestions/:suggestionId/respond
  if (!suggestionId) return respond(400, { error: 'suggestionId requis' });

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { accepted } = body;
  if (typeof accepted !== 'boolean') {
    return respond(400, { error: 'accepted (booléen) requis' });
  }

  // Keyed by (userId, suggestionId) — a suggestion belonging to another user
  // simply won't be found under this userId's partition, so this also
  // guards against cross-user access.
  const getRes = await ddb.send(new GetCommand({
    TableName: TABLE_SUGGESTIONS,
    Key: { userId, suggestionId },
  }));
  const suggestion = getRes.Item;
  if (!suggestion) return respond(404, { error: 'Suggestion introuvable' });

  const newStatut = accepted ? 'accepted' : 'rejected';

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_SUGGESTIONS,
      Key: { userId, suggestionId },
      ConditionExpression: '#s = :pending',
      UpdateExpression: 'SET #s = :newStatut',
      ExpressionAttributeNames: { '#s': 'statut' },
      ExpressionAttributeValues: { ':pending': 'pending', ':newStatut': newStatut },
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return respond(409, { error: 'Suggestion déjà traitée' });
    }
    throw e;
  }

  let taskId = null;
  if (accepted) {
    taskId = uuidv4();
    await ddb.send(new PutCommand({
      TableName: TABLE_TASKS,
      Item: {
        userId,
        taskId,
        content:          suggestion.content,
        category:         suggestion.category,
        profilLie:        suggestion.profilId,
        nonNegociableLie: null,
        statut:           'en_cours',
        createdAt:        new Date().toISOString(),
        dateCompletion:   null,
        deadline:         null,
      },
    }));
  }

  return respond(200, { success: true, suggestionId, statut: newStatut, taskId });
}

// ─── Cercle d'appartenance ──────────────────────────────────────────────────────
//
// Curation 100% manuelle : les événements sont écrits directement en DynamoDB
// par l'admin (voir dynamo/notify-cercle-event.js pour la notification), le
// champ `cercle` de discipline_users est assigné à la main. Aucune logique de
// génération/anonymisation automatique ici — juste lecture et un "vu" marker.
// Jamais de compteur de membres ou d'événements retourné, seulement la liste.

// ─── GET /cercle/events ────────────────────────────────────────────────────────

async function handleGetCercleEvents(userId) {
  const userRes = await ddb.send(new GetCommand({
    TableName: TABLE_USERS,
    Key: { userId },
  }));

  const cercle = userRes.Item?.cercle;
  if (!cercle) return respond(200, { events: [], hasUnseen: false });

  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_CERCLE_EVENTS,
    KeyConditionExpression: 'cercle = :c',
    ExpressionAttributeValues: { ':c': cercle },
  }));

  // 1.6.0 : un utilisateur anglophone ne voit que les événements traduits
  // (titreEn / contenuEn), jamais le texte français.
  const events = cercleEventsForLanguage(res.Items || [], i18n.userLanguage(userRes.Item))
    .sort((a, b) => (b.datePublication || '').localeCompare(a.datePublication || ''))
    .slice(0, CERCLE_EVENTS_LIMIT);

  const dernierCercleVu = userRes.Item?.dernierCercleVu;
  const hasUnseen = events.length > 0 && (!dernierCercleVu || events[0].datePublication > dernierCercleVu);

  return respond(200, { events, hasUnseen });
}

function cercleEventsForLanguage(items, language) {
  if (language !== 'en') return items;
  return items
    .filter(e => typeof e.titreEn === 'string' && e.titreEn.trim() && typeof e.contenuEn === 'string' && e.contenuEn.trim())
    .map(e => ({ ...e, titre: e.titreEn, contenu: e.contenuEn }));
}

// ─── PATCH /cercle/vu ──────────────────────────────────────────────────────────

async function handlePatchCercleVu(userId) {
  await ddb.send(new UpdateCommand({
    TableName: TABLE_USERS,
    Key: { userId },
    UpdateExpression: 'SET dernierCercleVu = :d',
    ExpressionAttributeValues: { ':d': new Date().toISOString() },
  }));

  return respond(200, { success: true });
}

// ─── Premium ──────────────────────────────────────────────────────────────────

async function getUserItem(userId) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
  return res.Item || null;
}

// Routes qui déclenchent un appel IA (coût) : réservées au premium.
async function requirePremium(userId) {
  const user = await getUserItem(userId);
  if (isPremium(user)) return null;
  return respond(402, { error: 'Fonction réservée à Premium', code: 'premium_required' });
}

// ─── POST /subscription/sync ──────────────────────────────────────────────────
// Appelée par l'app juste après un achat ou une restauration : met à jour
// discipline_users.abonnement depuis l'API REST RevenueCat, sans attendre le
// webhook (qui reste la source des événements analytiques).

const RC_ENTITLEMENT = 'premium';

function abonnementFromSubscriber(subscriber, now = Date.now()) {
  const ent = subscriber?.entitlements?.[RC_ENTITLEMENT];
  if (!ent) return null;
  const productId = ent.product_identifier;
  const sub       = subscriber.subscriptions?.[productId] || {};
  const expiresAt = ent.expires_date || sub.expires_date || null;
  const expired   = !expiresAt || Date.parse(expiresAt) <= now;
  const isTrial   = !expired && sub.period_type === 'trial';
  let status;
  if (expired)                          status = 'expired';
  else if (sub.billing_issues_detected_at) status = 'billing_issue';
  else if (sub.unsubscribe_detected_at)  status = 'cancelled';
  else                                   status = isTrial ? 'trial' : 'active';
  return {
    status,
    productId,
    expiresAt,
    isTrial,
    store:       sub.store ? String(sub.store).toUpperCase() : null,
    environment: sub.is_sandbox ? 'SANDBOX' : 'PRODUCTION',
  };
}

async function handleSubscriptionSync(userId) {
  const key = process.env.REVENUECAT_SECRET_API_KEY;
  if (!key) return respond(503, { error: 'Synchronisation indisponible' });

  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.error(JSON.stringify({ type: 'revenuecat_sync_failed', userId, status: res.status }));
    return respond(502, { error: 'RevenueCat indisponible' });
  }
  const { subscriber } = await res.json();

  const user = await getUserItem(userId);
  if (!user) return respond(404, { error: 'Utilisateur introuvable' });

  const fresh = abonnementFromSubscriber(subscriber);
  if (fresh || user.abonnement) {
    const abonnement = {
      ...(user.abonnement || {}),           // conserve lastEventId / lastEventAt du webhook
      ...(fresh || { status: 'expired', isTrial: false }),
      updatedAt: new Date().toISOString(),
      syncedAt:  new Date().toISOString(),
    };
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS,
      Key: { userId },
      UpdateExpression: 'SET abonnement = :a',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: { ':a': abonnement },
    }));
    user.abonnement = abonnement;
  }

  console.log(JSON.stringify({ type: 'revenuecat_sync', userId, status: user.abonnement?.status ?? null }));
  return respond(200, { premium: premiumView(user) });
}

// ─── POST /events ─────────────────────────────────────────────────────────────
// Événements analytiques émis par l'app (les achats viennent du webhook).
// Une ligne JSON par événement dans CloudWatch, filtrable par type = "analytics".

const CLIENT_EVENTS = new Set([
  'paywall_viewed', 'restore',
  'ritual_opened', 'ritual_step_completed', 'ritual_skipped', 'ritual_completed',
  'tasks_captured_count', 'tasks_completed_count',
  // 1.5.0
  'onboarding_started', 'onboarding_completed', 'first_priorities_viewed',
  'weekly_review_opened', 'weekly_review_completed',
  // 1.5.1
  'mic_permission_prompt_shown', 'mic_permission_granted', 'mic_permission_denied',
  'mic_settings_opened', 'speech_error',
]);
const STEP_EVENTS = new Set(['ritual_step_completed', 'ritual_skipped']);
const RITUAL_SOURCES = new Set(['notification', 'sms', 'bouton']);
const COUNT_PROPS    = ['count', 'tasks_captured_count', 'tasks_completed_count'];

function intBetween(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

async function handleEvent(event, userId) {
  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }
  if (!CLIENT_EVENTS.has(body.event)) return respond(400, { error: 'Événement inconnu' });

  const props = body.props || {};
  const clean = {};
  if (typeof props.source === 'string')   clean.source   = props.source.slice(0, 32);
  if (typeof props.platform === 'string') clean.platform = props.platform.slice(0, 16);
  if (typeof props.found === 'boolean')   clean.found    = props.found;
  if (typeof props.code === 'string')     clean.code     = props.code.slice(0, 48);
  if (typeof props.screen === 'string')   clean.screen   = props.screen.slice(0, 32);
  if (body.event === 'ritual_opened' && !RITUAL_SOURCES.has(clean.source)) {
    return respond(400, { error: 'source inconnue' });
  }
  if (intBetween(props.step, 1, STEP_EVENTS.has(body.event) ? 3 : 5)) clean.step = props.step;
  if (STEP_EVENTS.has(body.event) && !clean.step) {
    return respond(400, { error: 'step (1 à 3) requis' });
  }
  for (const k of COUNT_PROPS) if (intBetween(props[k], 0, 100)) clean[k] = props[k];
  if (intBetween(props.duree_s, 0, 3600)) clean.duree_s = props.duree_s;

  console.log(JSON.stringify({ type: 'analytics', event: body.event, userId, ts: new Date().toISOString(), origin: 'app', ...clean }));

  // Journal du rituel (détection du décrochage) : jour du bilan terminé.
  if (body.event === 'ritual_completed') {
    const { bilanDate } = rituelDays(await getUserTimezone(userId));
    await goals.recordRituel(userId, bilanDate, 'termine').catch(e => console.error('recordRituel error:', e.name));
  }
  return respond(200, { success: true });
}

// ─── 1.5.0 : réalisations, entretien, onboarding, revue (lambdas/api/goals.js) ─

const goals = createGoals({
  ddb, respond,
  tables: { TABLE_PROFILS, TABLE_USERS, TABLE_TASKS, TABLE_SIGNAUX },
  getProfils, getUserItem, isPremium, slugify, getLocalDateString, rituelDays, localDateOf, getAllTasks, touchTasksUpdatedAt,
});

// ─── Router ───────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  requestLanguage = i18n.headerLanguage(event.headers);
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
  if (method === 'DELETE' && path.match(/\/tasks\/[^/]+$/))          return handleDeleteTask(event, userId);
  if (method === 'GET'  && path.endsWith('/priorities/today'))       return handleGetPrioritiesToday(userId);
  if (method === 'GET'  && path.endsWith('/priorities/tomorrow'))    return handleGetPrioritiesTomorrow(userId);
  if (method === 'GET'  && path.endsWith('/rituel/bilan'))           return (await requirePremium(userId)) || handleGetRituelBilan(userId);
  if (method === 'POST' && path.endsWith('/rituel/demain'))          return (await requirePremium(userId)) || handleRituelDemain(userId);
  if (method === 'POST' && path.endsWith('/priorities/recalculate')) return (await requirePremium(userId)) || handleRecalculate(userId);
  if (method === 'POST' && path.endsWith('/push/register'))          return handlePushRegister(event, userId);
  if (method === 'POST' && path.endsWith('/push/unregister'))        return handlePushUnregister(event, userId);
  if (method === 'DELETE' && path.endsWith('/users/me'))             return handleDeleteMe(userId);
  if (method === 'GET'  && path.endsWith('/profils'))                return handleGetProfils(userId);
  if (method === 'POST' && path.endsWith('/profils'))                return goals.handleCreateProfils(event, userId);
  if (method === 'PATCH' && path.match(/\/profils\/[^/]+$/))         return goals.handlePatchProfil(event, userId);
  if (method === 'POST' && path.match(/\/profils\/[^/]+\/drift$/))   return goals.handleDriftAction(event, userId);
  if (method === 'POST' && path.match(/\/profils\/[^/]+\/invitation-vue$/)) return goals.handleInvitationVue(event, userId);
  if (method === 'POST' && path.endsWith('/clarifications'))         return goals.handleStartClarification(event, userId);
  if (method === 'POST' && path.match(/\/clarifications\/[^/]+\/reponse$/)) return goals.handleClarificationAnswer(event, userId);
  if (method === 'POST' && path.match(/\/clarifications\/[^/]+\/valider$/)) return goals.handleValidateClarification(event, userId);
  if (method === 'GET'  && path.match(/\/clarifications\/[^/]+$/))   return goals.handleGetClarification(event, userId);
  if (method === 'POST' && path.endsWith('/onboarding/premieres-priorites')) return goals.handleFirstPriorities(event, userId);
  if (method === 'POST' && path.endsWith('/rituel/revue'))           return (await requirePremium(userId)) || goals.handlePostRevue(event, userId);
  if (method === 'DELETE' && path.match(/\/profils\/[^/]+$/))        return handleDeleteProfil(event, userId);
  if (method === 'PATCH' && path.match(/\/profils\/[^/]+\/contrainte$/)) return goals.handlePatchContrainte(event, userId);
  if (method === 'GET'  && path.endsWith('/users/me'))               return handleGetMe(userId);
  if (method === 'PATCH' && path.endsWith('/users/me'))              return handlePatchMe(event, userId);
  if (method === 'PUT'  && path.endsWith('/users/me/timezone'))      return handlePutTimezone(event, userId);
  if (method === 'POST' && path.endsWith('/priorities/confirm'))     return handleConfirmPriorities(event, userId);
  if (method === 'POST' && path.match(/\/profils\/[^/]+\/suggestions$/)) return (await requirePremium(userId)) || handleGenerateSuggestions(event, userId);
  if (method === 'POST' && path.endsWith('/subscription/sync'))      return handleSubscriptionSync(userId);
  if (method === 'POST' && path.endsWith('/events'))                 return handleEvent(event, userId);
  if (method === 'GET'  && path.endsWith('/suggestions'))            return handleGetSuggestions(userId);
  if (method === 'POST' && path.match(/\/suggestions\/[^/]+\/respond$/)) return handleRespondSuggestion(event, userId);
  if (method === 'GET'  && path.endsWith('/cercle/events'))          return handleGetCercleEvents(userId);
  if (method === 'PATCH' && path.endsWith('/cercle/vu'))             return handlePatchCercleVu(userId);

  return respond(404, { error: 'Route non trouvée' });
};
