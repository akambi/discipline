'use strict';

const jwt = require('jsonwebtoken');
const { DynamoDBClient }                                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, GetCommand, UpdateCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand }                                 = require('@aws-sdk/client-lambda');
const { v4: uuidv4 }                                                  = require('uuid');
// Same code as lambdas/pilotage-soir/generateSuggestions.js — duplicated
// on purpose, each Lambda is deployed as an independent zip (see expo-push.js
// for the same pattern between push-morning/push-evening).
const { generateSuggestions }                                         = require('./generateSuggestions');

const REGION            = process.env.DYNAMODB_REGION       || 'us-east-1';
const TABLE_TASKS       = process.env.TABLE_TASKS           || 'discipline_tasks';
const TABLE_SIGNAUX     = process.env.TABLE_SIGNAUX         || 'discipline_signaux_soir';
const TABLE_USERS       = process.env.TABLE_USERS           || 'discipline_users';
const TABLE_PROFILS     = process.env.TABLE_PROFILS         || 'discipline_profils';
const TABLE_SUGGESTIONS = process.env.TABLE_SUGGESTIONS     || 'discipline_task_suggestions';
const TABLE_CERCLE_EVENTS = process.env.TABLE_CERCLE_EVENTS || 'discipline_cercle_events';
const CERCLE_EVENTS_LIMIT = 20;
const JWT_SECRET        = process.env.DISCIPLINE_JWT_SECRET;
const SOIR_LAMBDA_NAME  = process.env.SOIR_LAMBDA_NAME     || 'discipline-pilotage-soir';
const MAX_PROFILS_ACTIFS = 2;

const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const lambda = new LambdaClient({ region: REGION });

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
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
  const payload = JSON.stringify({ userId, dayOffset: 0 });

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
  if (result.date) {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_SIGNAUX,
      Key: { userId, date: result.date },
      UpdateExpression: 'SET recalculeManuel = :t',
      ExpressionAttributeValues: { ':t': true },
    }));
  }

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
  const exprNames    = {};
  const exprValues   = { ':pt': expoPushToken };

  if (timezone) {
    updateExpr.push('#tz = :tz');
    exprNames['#tz'] = 'timezone';
    exprValues[':tz'] = timezone;
  }

  await ddb.send(new UpdateCommand({
    TableName: TABLE_USERS,
    Key: { userId },
    UpdateExpression: updateExpr.join(', '),
    ExpressionAttributeNames: exprNames,
    ExpressionAttributeValues: exprValues,
  }));

  return respond(200, { success: true });
}

// ─── GET /users/me ─────────────────────────────────────────────────────────────

async function handleGetMe(userId) {
  const res = await ddb.send(new GetCommand({
    TableName: TABLE_USERS,
    Key: { userId },
  }));

  if (!res.Item) return respond(404, { error: 'Utilisateur introuvable' });

  const user = res.Item;
  return respond(200, {
    userId:                 user.userId,
    email:                  user.email,
    prenom:                 user.prenom,
    timezone:               user.timezone,
    heureNotifMatin:        user.heureNotifMatin        || DEFAULT_HEURE_NOTIF_MATIN,
    heureNotifSoir:         user.heureNotifSoir         || DEFAULT_HEURE_NOTIF_SOIR,
    heureNotifConfirmation: user.heureNotifConfirmation || DEFAULT_HEURE_NOTIF_CONFIRMATION,
    heureRappelSignal:      user.heureRappelSignal      || DEFAULT_HEURE_RAPPEL_SIGNAL,
    phoneNumber:            user.phoneNumber            || null,
    notifMatinActive:        user.notifMatinActive        !== false,
    notifMidiActive:         user.notifMidiActive         !== false,
    notifSoirActive:         user.notifSoirActive         !== false,
    notifConfirmationActive: user.notifConfirmationActive !== false,
  });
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
  } = body;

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
    const nom        = String(p.nom).trim();
    const profilId   = (p.profilId && String(p.profilId).trim()) || slugify(nom) || `profil_${Date.now()}`;
    const contrainte = String(p.contrainte || '').trim();
    const item = {
      userId,
      profilId,
      nom,
      objectifEmotionnel: nom,
      actif:          true,
      nonNegociables: [],
      priorite:       nextPriorite++,
      createdAt:      now,
    };
    if (contrainte) {
      item.contrainte     = contrainte;
      item.contrainteDate = now;
    }
    return item;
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

// ─── PATCH /profils/:profilId/contrainte ───────────────────────────────────────

async function handlePatchContrainte(event, userId) {
  const path     = event.path || event.rawPath || '';
  const segments = path.split('/').filter(Boolean);
  const profilId = segments[segments.length - 2]; // .../profils/:profilId/contrainte
  if (!profilId) return respond(400, { error: 'profilId requis' });

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return respond(400, { error: 'Corps JSON invalide' });
  }

  const { contrainte } = body;
  if (typeof contrainte !== 'string') {
    return respond(400, { error: 'contrainte (chaîne, peut être vide) requise' });
  }

  const now = new Date().toISOString();

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS,
      Key: { userId, profilId },
      ConditionExpression: 'attribute_exists(userId)',
      UpdateExpression: 'SET contrainte = :c, contrainteDate = :d, besoinConfirmationContrainte = :f',
      ExpressionAttributeValues: { ':c': contrainte.trim(), ':d': now, ':f': false },
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return respond(404, { error: 'Profil introuvable' });
    }
    throw e;
  }

  return respond(200, { success: true, profilId, contrainte: contrainte.trim(), contrainteDate: now });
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

  let suggestions;
  try {
    suggestions = await generateSuggestions(profilRes.Item, tachesCompletees, suggestionsExistantes);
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

  const events = (res.Items || [])
    .sort((a, b) => (b.datePublication || '').localeCompare(a.datePublication || ''))
    .slice(0, CERCLE_EVENTS_LIMIT);

  const dernierCercleVu = userRes.Item?.dernierCercleVu;
  const hasUnseen = events.length > 0 && (!dernierCercleVu || events[0].datePublication > dernierCercleVu);

  return respond(200, { events, hasUnseen });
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
  if (method === 'DELETE' && path.match(/\/profils\/[^/]+$/))        return handleDeleteProfil(event, userId);
  if (method === 'PATCH' && path.match(/\/profils\/[^/]+\/contrainte$/)) return handlePatchContrainte(event, userId);
  if (method === 'GET'  && path.endsWith('/users/me'))               return handleGetMe(userId);
  if (method === 'PATCH' && path.endsWith('/users/me'))              return handlePatchMe(event, userId);
  if (method === 'POST' && path.endsWith('/priorities/confirm'))     return handleConfirmPriorities(event, userId);
  if (method === 'POST' && path.match(/\/profils\/[^/]+\/suggestions$/)) return handleGenerateSuggestions(event, userId);
  if (method === 'GET'  && path.endsWith('/suggestions'))            return handleGetSuggestions(userId);
  if (method === 'POST' && path.match(/\/suggestions\/[^/]+\/respond$/)) return handleRespondSuggestion(event, userId);
  if (method === 'GET'  && path.endsWith('/cercle/events'))          return handleGetCercleEvents(userId);
  if (method === 'PATCH' && path.endsWith('/cercle/vu'))             return handlePatchCercleVu(userId);

  return respond(404, { error: 'Route non trouvée' });
};
