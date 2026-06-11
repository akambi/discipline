'use strict';

const { DynamoDBClient }                              = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');

const TABLE_USERS    = process.env.DYNAMO_TABLE || 'coaching-immo-users';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'https://bilan.reussiraletranger.com';
const SCORE_MIN_VALIDE = 2;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const headers = {
  'Access-Control-Allow-Origin':  ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

// ──────────────────────────────────────────────
//  Handler principal
// ──────────────────────────────────────────────
exports.handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { type } = body;

    if (type === 'hebdo')   return await handleHebdo(body);
    if (type === 'mensuel') return await handleMensuel(body);

    return respond(400, { error: 'type invalide — attendu: hebdo ou mensuel' });
  } catch (err) {
    console.error('handler error:', err);
    return respond(500, { error: 'Erreur serveur' });
  }
};

// ──────────────────────────────────────────────
//  Bilan hebdomadaire
// ──────────────────────────────────────────────
async function handleHebdo(body) {
  const { userId, semaine, reponses } = body;

  if (!userId)   return respond(400, { error: 'userId requis' });
  if (!semaine)  return respond(400, { error: 'semaine requis' });
  if (!reponses) return respond(400, { error: 'reponses requises' });

  const profil = await getProfil(userId);
  if (!profil) return respond(404, { error: 'Profil introuvable' });

  // Questions actives pour le calcul du score
  const questions = buildQuestionsHebdo(profil, reponses);
  const score     = calcScore(reponses, questions);

  // Mise à jour des stats
  profil.stats = updateStats(profil, score, reponses, questions);

  // Archiver le signal si présent
  if (reponses.signal_realise !== undefined && profil.signal_semaine) {
    archiverSignal(profil, semaine, reponses.signal_realise);
  }

  // Horodatage
  profil.dernierBilanHebdo = new Date().toISOString().split('T')[0];

  await saveProfil(profil);

  return respond(200, {
    success: true,
    score,
    prenom: profil.prenom || '',
  });
}

// ──────────────────────────────────────────────
//  Bilan mensuel
// ──────────────────────────────────────────────
async function handleMensuel(body) {
  const { userId, mois, donnees } = body;

  if (!userId)  return respond(400, { error: 'userId requis' });
  if (!mois)    return respond(400, { error: 'mois requis' });
  if (!donnees) return respond(400, { error: 'donnees requises' });

  const profil = await getProfil(userId);
  if (!profil) return respond(404, { error: 'Profil introuvable' });

  // Merge : ne pas écraser les champs déjà renseignés
  if (!profil.historique_mensuel) profil.historique_mensuel = {};
  const existing = profil.historique_mensuel[mois] || {};

  const merged = Object.assign({}, donnees);
  for (const key of Object.keys(existing)) {
    if (existing[key] !== null && existing[key] !== undefined) {
      merged[key] = existing[key]; // préserver la valeur existante
    }
  }

  profil.historique_mensuel[mois] = merged;
  profil.dernierBilanMensuel = new Date().toISOString().split('T')[0];

  await saveProfil(profil);

  return respond(200, {
    success: true,
    prenom: profil.prenom || '',
  });
}

// ──────────────────────────────────────────────
//  Helpers
// ──────────────────────────────────────────────
async function getProfil(userId) {
  try {
    const res = await ddb.send(new GetCommand({ TableName: TABLE_USERS, Key: { userId } }));
    return res.Item || null;
  } catch (e) {
    console.error('getProfil error:', e);
    return null;
  }
}

async function saveProfil(profil) {
  await ddb.send(new PutCommand({ TableName: TABLE_USERS, Item: profil }));
}

function buildQuestionsHebdo(profil, reponses) {
  const questions = [
    { key: 'budget',   negatif: false },
    { key: 'epargne',  negatif: false },
    { key: 'credit',   negatif: false },
  ];
  if (reponses.signal_realise !== undefined) {
    questions.push({ key: 'signal_realise', negatif: false });
  }
  return questions;
}

function calcScore(reponses, questions) {
  return questions.reduce((acc, q) => {
    const rep = reponses[q.key];
    if (rep === undefined) return acc;
    return acc + ((q.negatif ? rep === false : rep === true) ? 1 : 0);
  }, 0);
}

function getMoisCourant() {
  return new Date().toISOString().slice(0, 7);
}

function updateStats(profil, score, reponses, questions) {
  const moisCourant = getMoisCourant();
  const stats = profil.stats || {};

  if (stats.moisCourant !== moisCourant) {
    stats.moisCourant    = moisCourant;
    stats.scoreMensuel   = 0;
    stats.bilansMois     = 0;
    stats.semValideesMois = 0;
  }

  stats.scoreMensuel    = (stats.scoreMensuel    || 0) + score;
  stats.bilansMois      = (stats.bilansMois      || 0) + 1;
  stats.maxMensuel      = stats.bilansMois * questions.length;

  if (score >= SCORE_MIN_VALIDE) {
    stats.semValideesMois = (stats.semValideesMois || 0) + 1;
    stats.streak          = (stats.streak          || 0) + 1;
    stats.streakMax       = Math.max(stats.streak, stats.streakMax || 0);
  } else {
    stats.streak = 0;
  }

  const mode = profil.mode_actif;
  if (mode === 'maitrise') {
    stats.moisSansDecouvert  = reponses['decouvert']      === false
      ? (stats.moisSansDecouvert  || 0) + 1 : 0;
  }
  if (mode === 'alleg') {
    stats.semainesSansCharge = reponses['nouvelle_charge'] === false
      ? (stats.semainesSansCharge || 0) + 1 : 0;
  }
  if (mode === 'epargne') {
    stats.semainesSansRetrait = reponses['retrait'] === false
      ? (stats.semainesSansRetrait || 0) + 1 : 0;
  }

  stats.dernierBilan = new Date().toISOString().split('T')[0];
  return stats;
}

function archiverSignal(profil, semaine, realise) {
  if (!profil.signal_semaine) return profil;
  if (!profil.historique_signaux) profil.historique_signaux = [];

  const dejaArchive = profil.historique_signaux.some(s => s.semaine === semaine);
  if (!dejaArchive) {
    profil.historique_signaux.unshift({
      semaine,
      signal:  profil.signal_semaine,
      realise: realise !== undefined ? realise : null,
    });
    profil.historique_signaux = profil.historique_signaux.slice(0, 20);
  }
  return profil;
}

function respond(statusCode, body) {
  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}
