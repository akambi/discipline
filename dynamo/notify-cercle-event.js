'use strict';

/**
 * Envoie manuellement une notification push aux membres d'un cercle pour un
 * événement déjà écrit en DynamoDB (discipline_cercle_events).
 *
 * Pas de job planifié : l'admin écrit l'événement à la main (avec
 * `important: true`), puis exécute ce script pour notifier.
 *
 * Usage:
 *   node dynamo/notify-cercle-event.js <cercle> <eventId>
 */

const { DynamoDBClient }                                  = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, ScanCommand }  = require('@aws-sdk/lib-dynamodb');
// Même module que push-morning/push-evening/push-reminder — réutilisé tel
// quel plutôt que dupliqué, ce script n'étant pas déployé comme un zip Lambda
// indépendant (voir lambdas/api/index.js pour la même remarque sur generateSuggestions.js).
const { sendExpoPush } = require('../lambdas/push-morning/expo-push');
const { t, userLanguage } = require('../lambdas/push-morning/i18n');

const REGION              = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS         = process.env.TABLE_USERS         || 'discipline_users';
const TABLE_CERCLE_EVENTS = process.env.TABLE_CERCLE_EVENTS || 'discipline_cercle_events';

const MAX_LINE_LENGTH = 60;
const MAX_BODY_LENGTH = 178; // même marge que push-morning/index.js pour les aperçus lock-screen

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function truncate(str, maxLength) {
  return str.length > maxLength ? `${str.slice(0, maxLength - 1)}…` : str;
}

async function notifyCercleEvent(cercle, eventId) {
  const eventRes = await ddb.send(new GetCommand({
    TableName: TABLE_CERCLE_EVENTS,
    Key: { cercle, eventId },
  }));

  const cercleEvent = eventRes.Item;
  if (!cercleEvent) {
    console.error(`❌ Événement introuvable : cercle="${cercle}" eventId="${eventId}"`);
    process.exit(1);
  }

  const usersRes = await ddb.send(new ScanCommand({
    TableName: TABLE_USERS,
    FilterExpression: 'cercle = :c AND attribute_exists(expoPushToken)',
    ExpressionAttributeValues: { ':c': cercle },
  }));

  const users = (usersRes.Items || []).filter(u => u.expoPushToken);
  if (users.length === 0) {
    console.log(`Aucun utilisateur avec expoPushToken dans le cercle "${cercle}" — rien à envoyer.`);
    return;
  }

  // 1.6.0 : un membre anglophone reçoit la version anglaise (titreEn /
  // contenuEn) ; sans traduction, il n'est pas notifié (jamais de texte
  // français pour lui, voir docs/SPEC-i18n.md §4.1).
  const hasEn = !!(cercleEvent.titreEn && cercleEvent.contenuEn);
  const messages = [];
  let skippedEn = 0;
  for (const u of users) {
    const lang = userLanguage(u);
    if (lang === 'en' && !hasEn) { skippedEn++; continue; }
    const titre   = lang === 'en' ? cercleEvent.titreEn : cercleEvent.titre;
    const contenu = lang === 'en' ? cercleEvent.contenuEn : cercleEvent.contenu;
    messages.push({
      to:    u.expoPushToken,
      title: truncate(titre || t(lang, 'push.circle.title'), MAX_LINE_LENGTH),
      body:  truncate(contenu || '', MAX_BODY_LENGTH),
      data:  { screen: 'cercle' },
    });
  }
  if (skippedEn > 0) {
    console.log(`⚠️  ${skippedEn} membre(s) anglophone(s) non notifié(s) : ajoute titreEn et contenuEn à l'événement.`);
  }
  if (messages.length === 0) {
    console.log('Aucun message à envoyer.');
    return;
  }

  const results = await sendExpoPush(messages);
  console.log(`Notifié ${messages.length} utilisateur(s) du cercle "${cercle}" pour l'événement "${eventId}".`);
  console.log(results);
}

const [, , cercle, eventId] = process.argv;

if (!cercle || !eventId) {
  console.error('Usage: node dynamo/notify-cercle-event.js <cercle> <eventId>');
  process.exit(1);
}

notifyCercleEvent(cercle, eventId).catch(e => {
  console.error('Erreur:', e.message);
  process.exit(1);
});
