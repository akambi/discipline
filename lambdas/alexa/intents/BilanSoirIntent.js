const Alexa = require('ask-sdk-core');
const { DynamoDBClient }                                                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, UpdateCommand }                           = require('@aws-sdk/lib-dynamodb');
const { DISCIPLINE_USER_ID }                                                          = require('../utils');

const REGION          = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_SIGNAUX   = process.env.TABLE_SIGNAUX   || 'discipline_signaux_soir';
const TABLE_TASKS     = process.env.TABLE_TASKS     || 'discipline_tasks';
const TIMEZONE_OFFSET = parseInt(process.env.TIMEZONE_OFFSET || '-4', 10);

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function getLocalDate() {
  const local = new Date(Date.now() + TIMEZONE_OFFSET * 3600 * 1000);
  return local.toISOString().slice(0, 10);
}

// Lit l'état du bilan en cours depuis DynamoDB (fallback quand la session Alexa est fermée)
async function lireBilanEnCours(userId) {
  const today = getLocalDate();
  const result = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
  }));
  const item = result.Item;
  console.log('[BilanSoir] lireBilanEnCours item keys:', item ? Object.keys(item) : 'null');

  if (!item?.signaux?.length) {
    console.log('[BilanSoir] lireBilanEnCours: pas de signaux');
    return null;
  }

  const signaux = item.signaux.filter(s => s.taskId);
  console.log('[BilanSoir] lireBilanEnCours: signaux filtrés =', signaux.length, '/', item.signaux.length, '— bilanSoirEnCours:', JSON.stringify(item.bilanSoirEnCours));

  const enCours = item.bilanSoirEnCours;
  if (!enCours?.active) {
    console.log('[BilanSoir] lireBilanEnCours: pas de bilan actif');
    return null;
  }

  if (signaux.length === 0) {
    console.log('[BilanSoir] lireBilanEnCours: tous les signaux sans taskId');
    return null;
  }

  return { signaux, currentIndex: enCours.currentIndex ?? 0, reponses: enCours.reponses ?? [], userId };
}

// Persiste l'état du bilan dans discipline_signaux_soir pour survivre à la fermeture de session
async function sauvegarderBilanEnCours(userId, currentIndex, reponses) {
  const today = getLocalDate();
  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
    UpdateExpression: 'SET bilanSoirEnCours = :b',
    ExpressionAttributeValues: {
      ':b': { active: true, currentIndex, reponses, debutA: new Date().toISOString() },
    },
  }));
}

async function clotureBilanEnCours(userId) {
  const today = getLocalDate();
  await ddb.send(new UpdateCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
    UpdateExpression: 'SET bilanSoirEnCours = :b',
    ExpressionAttributeValues: { ':b': { active: false } },
  }));
}

// Démarre le bilan du soir — appelé par BilanSoirIntentHandler ET handleBilanSoir dans index.js
async function demarrerBilanSoir(h, userId) {
  const today = getLocalDate();
  const result = await ddb.send(new GetCommand({
    TableName: TABLE_SIGNAUX,
    Key: { userId, date: today },
  }));

  if (!result.Item?.signaux?.length) {
    return h.responseBuilder
      .speak("Pas de signaux pour aujourd'hui. Capture d'abord des tâches avec ton raccourci Signal.")
      .getResponse();
  }

  const signaux = result.Item.signaux.filter(s => s.taskId);

  if (signaux.length === 0) {
    return h.responseBuilder
      .speak("Aucune tâche à valider pour aujourd'hui.")
      .getResponse();
  }

  // Persister dans DynamoDB (survit à la fermeture de session Alexa)
  await sauvegarderBilanEnCours(userId, 0, []);

  // Aussi dans la session Alexa (pour le cas multi-tour sans fermeture)
  const sa = h.attributesManager.getSessionAttributes();
  sa.bilanSoir = { signaux, currentIndex: 0, reponses: [], userId };
  h.attributesManager.setSessionAttributes(sa);

  const question = signaux[0].question || `As-tu complété cette tâche : ${signaux[0].content} ?`;
  return h.responseBuilder
    .speak(`Bilan de la journée. ${question} Dis oui ou non pour répondre.`)
    .reprompt('Dis oui ou non.')
    .getResponse();
}

const BilanSoirIntentHandler = {
  canHandle(h) {
    return Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(h.requestEnvelope) === 'BilanSoirIntent';
  },
  async handle(h) {
    console.log('[BilanSoir] BilanSoirIntentHandler fired');
    return demarrerBilanSoir(h, DISCIPLINE_USER_ID);
  },
};

const BilanSoirOuiHandler = {
  canHandle(h) {
    const sa = h.attributesManager.getSessionAttributes();
    return Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(h.requestEnvelope) === 'AMAZON.YesIntent'
      && !!sa.bilanSoir;
  },
  async handle(h) {
    return traiterReponseBilan(h, true);
  },
};

const BilanSoirNonHandler = {
  canHandle(h) {
    const sa = h.attributesManager.getSessionAttributes();
    return Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(h.requestEnvelope) === 'AMAZON.NoIntent'
      && !!sa.bilanSoir;
  },
  async handle(h) {
    return traiterReponseBilan(h, false);
  },
};

// Reprend le bilan du soir depuis DynamoDB quand la session Alexa a été fermée
// Invoqué si l'utilisateur relance le skill après avoir entendu la question
const BilanSoirRepriseHandler = {
  canHandle(h) {
    const sa = h.attributesManager.getSessionAttributes();
    // Seulement si la session Alexa n'a plus le contexte (session fermée entre les tours)
    if (sa.bilanSoir) return false;
    const intent = Alexa.getIntentName(h.requestEnvelope);
    return Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest'
      && (intent === 'AMAZON.YesIntent' || intent === 'AMAZON.NoIntent');
  },
  async handle(h) {
    const intent  = Alexa.getIntentName(h.requestEnvelope);
    const reponse = intent === 'AMAZON.YesIntent';
    const userId  = DISCIPLINE_USER_ID;

    console.log('[BilanSoir] BilanSoirRepriseHandler fired, intent:', intent);

    const bilan = await lireBilanEnCours(userId);
    if (!bilan) {
      console.log('[BilanSoir] BilanSoirRepriseHandler: pas de bilan en cours');
      return h.responseBuilder
        .speak("Pas de bilan du soir en cours. Lance le bilan du soir d'abord.")
        .getResponse();
    }

    // Restaurer le contexte dans la session et traiter
    const sa = h.attributesManager.getSessionAttributes();
    sa.bilanSoir = bilan;
    h.attributesManager.setSessionAttributes(sa);

    return traiterReponseBilan(h, reponse);
  },
};

async function traiterReponseBilan(h, reponse) {
  const sa    = h.attributesManager.getSessionAttributes();
  const bilan = sa.bilanSoir;

  if (!bilan || !bilan.signaux || bilan.currentIndex >= bilan.signaux.length) {
    sa.bilanSoir = null;
    h.attributesManager.setSessionAttributes(sa);
    return h.responseBuilder
      .speak("Je n'ai plus le contexte du bilan. Relance le bilan du soir.")
      .getResponse();
  }

  const current = bilan.signaux[bilan.currentIndex];
  const userId  = bilan.userId;

  try {
    if (reponse) {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_TASKS,
        Key: { userId, taskId: current.taskId },
        UpdateExpression: 'SET #s = :done, #st = :complete, completedAt = :now, dateCompletion = :now, reconduire = :false',
        ExpressionAttributeNames: { '#s': 'status', '#st': 'statut' },
        ExpressionAttributeValues: { ':done': 'done', ':complete': 'complete', ':now': new Date().toISOString(), ':false': false },
      }));
    } else {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_TASKS,
        Key: { userId, taskId: current.taskId },
        UpdateExpression: 'SET reconduire = :true, reconduitLe = :now',
        ExpressionAttributeValues: { ':true': true, ':now': new Date().toISOString() },
      }));
    }
  } catch (e) {
    console.error('traiterReponseBilan UpdateCommand error:', e);
    sa.bilanSoir = null;
    h.attributesManager.setSessionAttributes(sa);
    await clotureBilanEnCours(userId).catch(() => {});
    return h.responseBuilder
      .speak("Je n'ai pas pu enregistrer ta réponse. Vérifie la connexion et relance le bilan.")
      .getResponse();
  }

  bilan.reponses.push({ taskId: current.taskId, fait: reponse });
  bilan.currentIndex++;

  if (bilan.currentIndex < bilan.signaux.length) {
    const next     = bilan.signaux[bilan.currentIndex];
    const question = next.question || `As-tu complété : ${next.content} ?`;

    sa.bilanSoir = bilan;
    h.attributesManager.setSessionAttributes(sa);

    // Mettre à jour DynamoDB pour la reprise si besoin
    await sauvegarderBilanEnCours(userId, bilan.currentIndex, bilan.reponses).catch(() => {});

    return h.responseBuilder
      .speak(question)
      .reprompt('Réponds par oui ou par non.')
      .getResponse();
  }

  // Bilan terminé
  sa.bilanSoir = null;
  h.attributesManager.setSessionAttributes(sa);
  await clotureBilanEnCours(userId).catch(() => {});

  const faites = bilan.reponses.filter(r => r.fait).length;
  const total  = bilan.reponses.length;

  let conclusion;
  if (faites === total) {
    conclusion = `Excellent. ${faites} tâche sur ${total} complétée. Bonne soirée Akambi.`;
  } else if (faites >= 1) {
    conclusion = `Bien. ${faites} tâche sur ${total} complétée. ${total - faites} seront reconduites en priorité demain.`;
  } else {
    conclusion = `Aucune tâche complétée aujourd'hui. Elles seront reconduites en rouge demain. Bonne soirée.`;
  }

  return h.responseBuilder.speak(conclusion).getResponse();
}

module.exports = {
  BilanSoirIntentHandler,
  BilanSoirOuiHandler,
  BilanSoirNonHandler,
  BilanSoirRepriseHandler,
  demarrerBilanSoir,
};
