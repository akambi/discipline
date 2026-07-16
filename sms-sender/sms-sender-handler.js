'use strict';

const crypto = require('crypto');

const { DynamoDBClient }      = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');

const TABLE_USERS  = process.env.DYNAMO_TABLE        || 'coaching-immo-users';
const TABLE_TOKENS = process.env.DYNAMO_TOKENS_TABLE || 'coaching-immo-tokens';
const REGION       = process.env.AWS_REGION          || 'us-east-1';

// Webhook temporaire (Make.com) — en attendant la validation SMS par AWS
const SMS_WEBHOOK_URL = process.env.SMS_WEBHOOK_URL
  || 'https://hook.eu2.make.com/1p4g0m1q2q6ani6jtxrmji15ad9qoi38';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const sns = new SNSClient({ region: REGION });
const ssm = new SSMClient({ region: REGION });

// EDT = UTC-4 (été). À ajuster en UTC-5 (EST) en hiver si nécessaire.
const TIMEZONE_OFFSET = -4;

// Cache en mémoire — évite un appel SSM à chaque invocation Lambda
let _anthropicKey = null;

// ─── Handler ──────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  const triggerType = detectTriggerType(event);
  console.log(`Trigger: ${triggerType}`);

  const clients = await getClientsActifs();
  console.log(`Clients actifs avec téléphone: ${clients.length}`);

  for (const client of clients) {
    if (triggerType === 'hebdo') {
      await traiterBilanHebdo(client);
    } else if (triggerType === 'mensuel') {
      await traiterBilanMensuel(client);
    }
  }
};

// ─── Détection du type de déclenchement ───────────────────────────────────────

function detectTriggerType(event) {
  if (event['detail-type'] === 'CoachingBilanHebdo')   return 'hebdo';
  if (event['detail-type'] === 'CoachingBilanMensuel') return 'mensuel';

  const local = getLocalDate();
  const jour  = local.getUTCDay();
  return (jour === 5) ? 'hebdo' : 'mensuel';
}

// ─── Récupération des clients actifs ──────────────────────────────────────────

async function getClientsActifs() {
  const res = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'actif = :a AND attribute_exists(telephone)',
    ExpressionAttributeValues: { ':a': true },
  }));
  return res.Items || [];
}

// ─── Clé Anthropic via SSM ────────────────────────────────────────────────────

async function getAnthropicKey() {
  if (_anthropicKey) return _anthropicKey;
  const res = await ssm.send(new GetParameterCommand({
    Name:           '/coaching-immo/anthropic-api-key',
    WithDecryption: true,
  }));
  _anthropicKey = res.Parameter.Value;
  return _anthropicKey;
}

// ─── Création de token court ───────────────────────────────────────────────────

async function creerToken(data) {
  const token = crypto.randomBytes(3).toString('hex');
  const ttl   = Math.floor(Date.now() / 1000) + (7 * 24 * 3600);

  await ddb.send(new PutCommand({
    TableName: TABLE_TOKENS,
    Item: { token, ttl, ...data },
  }));
  return token;
}

// ─── Bilan hebdomadaire ────────────────────────────────────────────────────────

async function traiterBilanHebdo(client, options = {}) {
  const semaine      = getSemaineCourante();
  const dernierBilan = client.stats?.dernierBilan;
  const dejaFait     = dernierBilan && getSemaineFromDate(dernierBilan) === semaine;

  if (dejaFait) {
    console.log(`${client.prenom} — bilan hebdo déjà fait, pas de SMS`);
    return;
  }

  let questionQ4 = 'As-tu réalisé ton action de la semaine ?';
  if (client.signal_semaine) {
    const generated = await genererQuestionSignal(client.signal_semaine);
    if (generated) questionQ4 = generated;
  }

  const tokenData = {
    type:    'hebdo',
    userId:  client.userId,
    prenom:  client.prenom || '',
    mode:    getModeLabel(client.mode_actif),
    signal:  client.signal_semaine || '',
    q4:      questionQ4,
    semaine,
  };

  let token;
  if (options.dryRun) {
    token = crypto.randomBytes(3).toString('hex');
  } else {
    token = await creerToken(tokenData);
  }

  const url     = `https://bilan.reussiraletranger.com/hebdo.html?t=${token}`;
  const message = `Bonjour ${client.prenom}. Ton bilan de la semaine est en attente. Sans ça, le système ne peut pas mesurer ta progression : ${url}`;

  if (options.dryRun) {
    console.log(`[DRY-RUN] ${client.prenom} — token: ${token}`);
    console.log(`[DRY-RUN] URL: ${url}`);
    console.log(`[DRY-RUN] SMS: ${message}`);
    return { url, message, token };
  }

  await envoyerSMS(client.telephone, message);
  console.log(`SMS hebdo envoyé à ${client.prenom}`);
  return { url, message, token };
}

// ─── Bilan mensuel ────────────────────────────────────────────────────────────

async function traiterBilanMensuel(client, options = {}) {
  const moisPrec  = getMoisPrecedent();
  const histoMois = client.historique_mensuel?.[moisPrec] || {};

  const CHAMPS    = ['epargne', 'epicerie_resto', 'abonnements',
                     'vetements_divert', 'solde_credit', 'score_credit'];
  const manquants = CHAMPS.filter(k => histoMois[k] === null || histoMois[k] === undefined);

  if (manquants.length === 0) {
    console.log(`${client.prenom} — bilan mensuel complet, pas de SMS`);
    return;
  }

  const tokenData = {
    type:      'mensuel',
    userId:    client.userId,
    prenom:    client.prenom || '',
    mois:      moisPrec,
    manquants: manquants,
  };

  let token;
  if (options.dryRun) {
    token = crypto.randomBytes(3).toString('hex');
  } else {
    token = await creerToken(tokenData);
  }

  const url     = `https://bilan.reussiraletranger.com/mensuel.html?t=${token}`;
  const message = `Bonjour ${client.prenom}. Ton bilan de ${formatMois(moisPrec)} est incomplet. Le système ne peut pas calculer ta progression : ${url}`;

  if (options.dryRun) {
    console.log(`[DRY-RUN] ${client.prenom} — token: ${token}`);
    console.log(`[DRY-RUN] URL: ${url}`);
    console.log(`[DRY-RUN] SMS: ${message}`);
    return { url, message, token };
  }

  await envoyerSMS(client.telephone, message);
  console.log(`SMS mensuel envoyé à ${client.prenom} (${manquants.length} champs manquants)`);
  return { url, message, token };
}

// ─── Génération question q4 via Anthropic ─────────────────────────────────────

async function genererQuestionSignal(signal) {
  try {
    const apiKey   = await getAnthropicKey();
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: 80,
        messages: [{
          role:    'user',
          content: `Tu es un assistant vocal Alexa pour un coaching immobilier en français.
Le client avait ce signal cette semaine : "${signal}"
Génère UNE seule question courte en français, répondable par oui ou non,
qui vérifie si le client a réalisé cette action.
Commence par "As-tu" et reste sous 15 mots.
Réponds uniquement avec la question, rien d'autre.`,
        }],
      }),
    });
    const data = await response.json();
    return data?.content?.[0]?.text?.trim() || null;
  } catch (e) {
    console.error('genererQuestionSignal error:', e);
    return null;
  }
}

// ─── Envoi SMS via AWS SNS + webhook Make.com (en parallèle) ─────────────────

async function envoyerSMS(telephone, message) {
  const [snsResult, webhookResult] = await Promise.allSettled([
    sns.send(new PublishCommand({
      PhoneNumber: telephone,
      Message:     message,
      MessageAttributes: {
        'AWS.SNS.SMS.SMSType': {
          DataType:    'String',
          StringValue: 'Transactional',
        },
      },
    })),
    envoyerVersWebhook(telephone, message),
  ]);

  if (snsResult.status === 'rejected') {
    console.error('envoyerSMS — échec SNS:', snsResult.reason?.message || snsResult.reason);
  }
  if (webhookResult.status === 'rejected') {
    console.error('envoyerSMS — échec webhook:', webhookResult.reason?.message || webhookResult.reason);
  }
}

async function envoyerVersWebhook(telephone, message) {
  const res = await fetch(SMS_WEBHOOK_URL, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ telephone, message }),
  });
  if (!res.ok) {
    throw new Error(`Webhook HTTP ${res.status}`);
  }
}

// ─── Utilitaires date ─────────────────────────────────────────────────────────

function getLocalDate() {
  const now = new Date();
  return new Date(now.getTime() + TIMEZONE_OFFSET * 3600 * 1000);
}

function getSemaineCourante() {
  const d    = getLocalDate();
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo    = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getSemaineFromDate(dateStr) {
  const d    = new Date(dateStr);
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo    = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getMoisPrecedent() {
  const d = getLocalDate();
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

function formatMois(moisISO) {
  const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin',
                'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const [annee, m] = moisISO.split('-');
  return `${mois[parseInt(m) - 1]} ${annee}`;
}

function getModeLabel(modeActif) {
  const labels = {
    alleg:       'Allègement',
    maitrise:    'Maîtrise',
    credit:      'Crédit',
    epargne:     'Épargne',
    financement: 'Financement',
    acquisition: 'Acquisition',
  };
  return labels[modeActif] || modeActif || '';
}

// ─── Exports ──────────────────────────────────────────────────────────────────

// Point d'entrée Lambda
exports.handler = async (event) => {
  const triggerType = detectTriggerType(event);
  const clients     = await getClientsActifs();

  for (const client of clients) {
    if (triggerType === 'hebdo') {
      await traiterBilanHebdo(client);
    } else if (triggerType === 'mensuel') {
      await traiterBilanMensuel(client);
    }
  }
};

module.exports = {
  handler: exports.handler,   // ← inclure le handler explicitement
  traiterBilanHebdo,
  traiterBilanMensuel,
  getClientsActifs,
  envoyerSMS,
  detectTriggerType,
  getSemaineCourante,
  getSemaineFromDate,
  getMoisPrecedent,
  formatMois,
  creerToken,
};
