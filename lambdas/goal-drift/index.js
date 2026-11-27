'use strict';

// discipline-goal-drift (1.5.0) — détection quotidienne du décrochage
// (spec §4 bis c). EventBridge cron(0 8 * * ? *), aucun appel IA.
//
// Pour chaque réalisation active d'un utilisateur premium, calcule les
// signaux ; s'il y en a au moins un, et au plus une fois tous les 7 jours par
// réalisation, pose `driftCard` sur la réalisation. L'app l'affiche à la
// prochaine ouverture (pas de notification) et l'efface par
// POST /profils/:id/drift.

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { isPremium, logSkipNonPremium } = require('./premium');

const REGION        = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS   = process.env.TABLE_USERS     || 'discipline_users';
const TABLE_PROFILS = process.env.TABLE_PROFILS   || 'discipline_profils';
const TABLE_TASKS   = process.env.TABLE_TASKS     || 'discipline_tasks';
const TABLE_SIGNAUX = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';
const DEFAULT_TIMEZONE = 'America/Montreal';

const DAY = 86400e3;
const SEUILS = { prioriteBloqueeJours: 7, aucuneCaptureJours: 14, rituelsSautes: 3, recalculsSemaine: 3, frequenceJours: 7 };

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function localDate(ts, timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

function addDays(date, n) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toMs) {
  const t = Date.parse(fromIso || '');
  return Number.isFinite(t) ? Math.floor((toMs - t) / DAY) : null;
}

/**
 * Signaux de décrochage par réalisation (fonction pure, testée seule).
 * @returns {Map<string, { signaux: string[], joursSansAvancer: number }>}
 */
function computeDrift({ user, profils, tasks, signauxItems, now = Date.now() }) {
  const tz    = user.timezone || DEFAULT_TIMEZONE;
  const today = localDate(now, tz);
  const actives = profils.filter(p => p.actif === true).sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99));
  const dominant = actives[0]?.profilId;

  // Première apparition de chaque tâche dans les priorités (14 derniers jours).
  const firstSeen = new Map();
  for (const item of signauxItems) {
    for (const s of item.signauxInitiaux || item.signaux || []) {
      if (!firstSeen.has(s.taskId) || item.date < firstSeen.get(s.taskId)) firstSeen.set(s.taskId, item.date);
    }
  }
  const byId = new Map(tasks.map(t => [t.taskId, t]));

  // Rituel sauté 3 fois de suite : les 3 derniers jours proposés (hors aujourd'hui) sans fin.
  const journal = Object.entries(user.rituelJournal || {})
    .filter(([d]) => d < today)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, SEUILS.rituelsSautes);
  const rituelSaute = journal.length === SEUILS.rituelsSautes && journal.every(([, v]) => v === 'propose');

  const recalculs = (Array.isArray(user.recalculs) ? user.recalculs : []).filter(d => now - Date.parse(d) < 7 * DAY).length;

  const out = new Map();
  for (const p of actives) {
    const age = daysBetween(p.createdAt, now);
    if (age !== null && age < SEUILS.prioriteBloqueeJours) continue; // trop récente

    const signaux = [];
    const limiteBloquee = addDays(today, -SEUILS.prioriteBloqueeJours);
    const bloquee = [...firstSeen].some(([taskId, date]) => {
      const t = byId.get(taskId);
      return t && t.profilLie === p.profilId && t.statut === 'en_cours' && date <= limiteBloquee;
    });
    if (bloquee) signaux.push('priorite_bloquee');

    const derniereCapture = tasks
      .filter(t => t.profilLie === p.profilId && t.createdAt)
      .reduce((m, t) => Math.max(m, Date.parse(t.createdAt)), 0);
    if ((age === null || age >= SEUILS.aucuneCaptureJours) && now - derniereCapture >= SEUILS.aucuneCaptureJours * DAY) {
      signaux.push('aucune_capture');
    }

    if (p.profilId === dominant && rituelSaute) signaux.push('rituel_saute');
    if (p.profilId === dominant && recalculs > SEUILS.recalculsSemaine) signaux.push('recalculs');
    if (signaux.length === 0) continue;

    const derniereFin = tasks
      .filter(t => t.profilLie === p.profilId && t.statut === 'complete' && t.dateCompletion)
      .reduce((m, t) => Math.max(m, Date.parse(t.dateCompletion)), 0);
    const reference = Math.max(Date.parse(p.lastProgressAt || '') || 0, derniereFin, Date.parse(p.createdAt || '') || 0);
    out.set(p.profilId, { signaux, joursSansAvancer: reference ? Math.floor((now - reference) / DAY) : null });
  }
  return out;
}

/** Carte à poser : au plus une fois tous les 7 jours, jamais par-dessus une carte non traitée, jamais le jour de revue. */
function shouldWriteCard(profil, user, now = Date.now()) {
  if (profil.driftCard) return false;
  const last = Date.parse(profil.driftCardAt || '');
  if (Number.isFinite(last) && now - last < SEUILS.frequenceJours * DAY) return false;
  const today = localDate(now, user.timezone || DEFAULT_TIMEZONE);
  const jourRevue = Number.isInteger(user.jourRevue) ? user.jourRevue : 0;
  return new Date(`${today}T12:00:00Z`).getUTCDay() !== jourRevue;
}

async function queryAll(params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function processUser(user, now = Date.now()) {
  const tz    = user.timezone || DEFAULT_TIMEZONE;
  const today = localDate(now, tz);
  const [profils, tasks, signauxItems] = await Promise.all([
    queryAll({ TableName: TABLE_PROFILS, KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': user.userId } }),
    queryAll({ TableName: TABLE_TASKS, KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': user.userId } }),
    queryAll({
      TableName: TABLE_SIGNAUX,
      KeyConditionExpression: 'userId = :u AND #d BETWEEN :from AND :to',
      ExpressionAttributeNames: { '#d': 'date' },
      ExpressionAttributeValues: { ':u': user.userId, ':from': addDays(today, -14), ':to': today },
    }),
  ]);

  const drift = computeDrift({ user, profils, tasks, signauxItems, now });
  let cards = 0;
  for (const [profilId, { signaux, joursSansAvancer }] of drift) {
    for (const signal of signaux) {
      console.log(JSON.stringify({ type: 'analytics', event: 'drift_detected', userId: user.userId, ts: new Date(now).toISOString(), origin: 'server', signal }));
    }
    const profil = profils.find(p => p.profilId === profilId);
    if (!shouldWriteCard(profil, user, now)) continue;
    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS,
      Key: { userId: user.userId, profilId },
      ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(driftCard)',
      UpdateExpression: 'SET driftCard = :c',
      ExpressionAttributeValues: { ':c': { signaux, joursSansAvancer, detectedAt: new Date(now).toISOString() } },
    })).then(() => { cards++; }).catch(e => { if (e.name !== 'ConditionalCheckFailedException') throw e; });
  }
  return { userId: user.userId, signaux: drift.size, cards };
}

exports.handler = async (event = {}) => {
  let users;
  if (event.userId) {
    const res = await ddb.send(new ScanCommand({ TableName: TABLE_USERS, FilterExpression: 'userId = :u', ExpressionAttributeValues: { ':u': event.userId } }));
    users = res.Items || [];
  } else {
    users = [];
    let ExclusiveStartKey;
    do {
      const res = await ddb.send(new ScanCommand({ TableName: TABLE_USERS, FilterExpression: 'actif = :t', ExpressionAttributeValues: { ':t': true }, ExclusiveStartKey }));
      users.push(...(res.Items || []));
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
  }
  // Décrochage réservé au premium : les autres n'ont ni priorités ni rituel.
  const premium = users.filter(u => isPremium(u));
  logSkipNonPremium('discipline-goal-drift', users.length - premium.length);

  const results = [];
  for (const user of premium) {
    try {
      results.push(await processUser(user));
    } catch (e) {
      console.error(`Erreur décrochage pour ${user.userId}:`, e);
    }
  }
  const cards = results.reduce((n, r) => n + r.cards, 0);
  console.log(JSON.stringify({ type: 'goal_drift_run', users: results.length, cards }));
  return { processed: results.length, cards };
};

exports.computeDrift = computeDrift;
exports.shouldWriteCard = shouldWriteCard;
