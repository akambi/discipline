const { DynamoDBClient }                                                    = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, QueryCommand, PutCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { v4: uuidv4 }                                                         = require('uuid');
const { computeSignaux }                                                      = require('./computeSignaux');
// Same code as lambdas/api/generateSuggestions.js — duplicated on purpose,
// each Lambda is deployed as an independent zip (see expo-push.js for the
// same pattern between push-morning/push-evening).
const { generateSuggestions }                                                = require('./generateSuggestions');
const { isPremium, logSkipNonPremium }                                       = require('./premium');
const { userLanguage }                                                      = require('./i18n');
const { contexteLocal }                                                       = require('./goalContext');

const REGION            = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_PROFILS     = process.env.TABLE_PROFILS   || 'discipline_profils';
const TABLE_TASKS       = process.env.TABLE_TASKS     || 'discipline_tasks';
const TABLE_SIGNAUX     = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';
const TABLE_USERS       = process.env.TABLE_USERS     || 'discipline_users';
const TABLE_SUGGESTIONS = process.env.TABLE_SUGGESTIONS || 'discipline_task_suggestions';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const DEFAULT_TIMEZONE = 'America/Montreal';
const CONTRAINTE_FRESHNESS_MS = 30 * 24 * 60 * 60 * 1000;

// A contrainte only gates generation once it's actually stale — a profil
// with no contrainte at all follows the existing unconditional behavior.
// 1.5.0 : une revue hebdomadaire qui confirme l'obstacle (lastReviewedAt) ou
// une clarification récente (clarifiedAt) vaut confirmation.
function contrainteExpiree(profil) {
  if (!profil.contrainte || !profil.contrainteDate) return false;
  const last = Math.max(...[profil.contrainteDate, profil.lastReviewedAt, profil.clarifiedAt]
    .map(d => (d ? new Date(d).getTime() : 0)).filter(Number.isFinite));
  return Date.now() - last >= CONTRAINTE_FRESHNESS_MS;
}

// Same convention as lambdas/api/index.js and lambdas/push-morning/index.js.
function getLocalDateString(timezone, dayOffset = 0) {
  try {
    const target = new Date(Date.now() + dayOffset * 86400 * 1000);
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return formatter.format(target); // YYYY-MM-DD
  } catch {
    return new Date(Date.now() + dayOffset * 86400 * 1000).toISOString().slice(0, 10);
  }
}

async function getActiveTasks(userId) {
  // Only statut 'en_cours' counts as active — reconduire is a priority
  // boost applied in computeSignaux, not a criterion for inclusion here.
  // A task can only be 'en_cours' or 'complete' (see handlePatchTask), so
  // OR-ing on reconduire used to keep completed tasks eligible forever.
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_TASKS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: '#s = :active',
    ExpressionAttributeNames: { '#s': 'statut' },
    ExpressionAttributeValues: { ':uid': userId, ':active': 'en_cours' },
  }));
  return res.Items || [];
}

// Toutes les réalisations : les actives sont priorisées, les tâches des
// réalisations en pause ou accomplies sont exclues du calcul (1.5.0).
async function getProfils(userId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_PROFILS,
    KeyConditionExpression: 'userId = :uid',
    ExpressionAttributeValues: { ':uid': userId },
  }));
  const all = res.Items || [];
  return {
    actifs:   all.filter(p => p.actif === true).sort((a, b) => a.priorite - b.priorite),
    inactifs: new Set(all.filter(p => p.actif !== true).map(p => p.profilId)),
  };
}

async function getPendingSuggestionProfilIds(userId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_SUGGESTIONS,
    KeyConditionExpression: 'userId = :uid',
    FilterExpression: '#s = :pending',
    ExpressionAttributeNames: { '#s': 'statut' },
    ExpressionAttributeValues: { ':uid': userId, ':pending': 'pending' },
  }));
  return new Set((res.Items || []).map(s => s.profilId));
}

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

// For each active profil with no active task and no pending suggestion
// already awaiting the user's response, generate fresh suggestions. Runs
// before the "nothing to prioritize" early-return below so it still fires
// when a profil's tasks were all just completed (tasks.length === 0).
async function ensureSuggestionsForEmptyProfils(userId, profils, tasks, contexte = null) {
  if (profils.length === 0) return;

  const pendingProfilIds = await getPendingSuggestionProfilIds(userId);

  for (const profil of profils) {
    const hasActiveTask = tasks.some(t => t.profilLie === profil.profilId);
    if (hasActiveTask || pendingProfilIds.has(profil.profilId)) continue;

    if (contrainteExpiree(profil)) {
      // Don't regenerate against a stale contrainte — flag it for user
      // confirmation instead, and don't rewrite the flag every scheduled
      // run once it's already set.
      if (!profil.besoinConfirmationContrainte) {
        try {
          await ddb.send(new UpdateCommand({
            TableName: TABLE_PROFILS,
            Key: { userId, profilId: profil.profilId },
            UpdateExpression: 'SET besoinConfirmationContrainte = :true',
            ExpressionAttributeValues: { ':true': true },
          }));
          console.log(`Contrainte périmée pour ${userId} / profil ${profil.profilId} — confirmation requise avant régénération`);
        } catch (e) {
          console.error(`Erreur mise à jour besoinConfirmationContrainte pour ${userId} / profil ${profil.profilId}:`, e);
        }
      }
      continue;
    }

    try {
      const [tachesCompletees, suggestionsExistantes] = await Promise.all([
        getTachesCompletees(userId, profil.profilId),
        getSuggestionsExistantes(userId, profil.profilId),
      ]);
      const suggestions = await generateSuggestions(profil, tachesCompletees, suggestionsExistantes, contexte);
      const now = new Date().toISOString();
      for (const s of suggestions) {
        await ddb.send(new PutCommand({
          TableName: TABLE_SUGGESTIONS,
          Item: {
            userId,
            suggestionId: uuidv4(),
            profilId:     profil.profilId,
            content:      s.content,
            category:     s.category || 'personnel',
            createdAt:    now,
            statut:       'pending',
          },
        }));
      }
      console.log(`Suggestions générées pour ${userId} / profil ${profil.profilId}: ${suggestions.length}`);
    } catch (e) {
      console.error(`Erreur génération suggestions pour ${userId} / profil ${profil.profilId}:`, e);
    }
  }
}

const SOURCES = new Set(['soir', 'rituel', 'manuel']);

async function processUser(userId, timezone = DEFAULT_TIMEZONE, dayOffset = 1, source = 'soir', language = 'fr') {
  const [allTasks, { actifs: profils, inactifs }] = await Promise.all([
    getActiveTasks(userId),
    getProfils(userId),
  ]);
  const tasks = allTasks.filter(t => !(t.profilLie && inactifs.has(t.profilLie)));
  const contexte = contexteLocal(timezone, new Date(), language);

  await ensureSuggestionsForEmptyProfils(userId, profils, tasks, contexte);

  const date = getLocalDateString(timezone, dayOffset);

  if (tasks.length === 0 || profils.length === 0) {
    console.log(`Skipping ${userId}: ${tasks.length} tasks, ${profils.length} profils`);
    return { userId, date, signaux: [], empty: true };
  }

  const dominant   = profils.find(p => p.priorite === 1) || profils[0];
  const secondaire = profils.find(p => p.priorite === 2) || null;

  const signaux = await computeSignaux(dominant, secondaire, tasks, contexte);

  // signauxInitiaux : copie figée. `signaux` perd les tâches terminées dans la
  // journée (removeFromTodaySignaux) ; le bilan du rituel a besoin de la liste
  // d'origine pour les réafficher cochées.
  await ddb.send(new PutCommand({
    TableName: TABLE_SIGNAUX,
    Item: {
      userId, date, signaux,
      signauxInitiaux: signaux,
      source: SOURCES.has(source) ? source : 'soir',
      // 1.6.0 : langue des textes générés (raison, question).
      langue: language,
      createdAt: new Date().toISOString(),
    },
  }));

  console.log(`Signaux sauvegardés pour ${userId} — date ${date} (${source})`);
  return { userId, date, signaux };
}

exports.handler = async (event = {}) => {
  // Optional override for the target day; defaults to 1 (tomorrow) to
  // preserve the existing scheduled/evening-push behavior.
  const dayOffset = Number.isInteger(event.dayOffset) ? event.dayOffset : 1;

  // Single-user invocation (Alexa fallback, --dry-run CLI, or manual recalculate)
  if (event.userId) {
    const usersRes = await ddb.send(new ScanCommand({
      TableName: TABLE_USERS,
      FilterExpression: 'userId = :uid',
      ExpressionAttributeValues: { ':uid': event.userId },
    }));
    const user     = (usersRes.Items || [])[0];
    // Aucun appel IA (priorités, suggestions) pour un utilisateur non premium.
    if (!isPremium(user)) {
      logSkipNonPremium('discipline-pilotage-soir', 1);
      return { userId: event.userId, signaux: [], skipped: 'non_premium' };
    }
    const timezone = user?.timezone ?? DEFAULT_TIMEZONE;
    return processUser(event.userId, timezone, dayOffset, event.source, userLanguage(user));
  }

  // EventBridge cron — process all active users
  const usersRes = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'actif = :true',
    ExpressionAttributeValues: { ':true': true },
  }));

  const allUsers = usersRes.Items || [];
  const users    = allUsers.filter(u => isPremium(u));
  logSkipNonPremium('discipline-pilotage-soir', allUsers.length - users.length);
  const results  = [];

  for (const user of users) {
    try {
      const timezone = user.timezone ?? DEFAULT_TIMEZONE;
      const result   = await processUser(user.userId, timezone, dayOffset, 'soir', userLanguage(user));
      if (!result.empty) results.push(result);
    } catch (e) {
      console.error(`Erreur pour ${user.userId}:`, e);
    }
  }

  return { processed: results.length, results };
};

// CLI: node index.js --userId=aka --dry-run
if (require.main === module) {
  const args       = process.argv.slice(2);
  const userIdArg  = args.find(a => a.startsWith('--userId='));
  const userId     = userIdArg ? userIdArg.split('=')[1] : null;
  const dryRun     = args.includes('--dry-run');

  if (!userId) { console.error('Usage: node index.js --userId=<id> [--dry-run]'); process.exit(1); }

  exports.handler({ userId, dryRun })
    .then(r => { console.log(JSON.stringify(r, null, 2)); })
    .catch(e => { console.error(e); process.exit(1); });
}
