const { DynamoDBClient, CreateTableCommand, ListTablesCommand, UpdateTableCommand } = require('@aws-sdk/client-dynamodb');

const REGION = process.env.DYNAMODB_REGION || 'us-east-1';

const tables = [
  {
    TableName: 'discipline_users',
    KeySchema: [
      { AttributeName: 'userId', KeyType: 'HASH' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId',  AttributeType: 'S' },
      { AttributeName: 'email',   AttributeType: 'S' },
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: 'email-index',
        KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'discipline_magic_tokens',
    KeySchema: [
      { AttributeName: 'token', KeyType: 'HASH' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'token', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    // TTL attribute: ttl (epoch seconds) — enable via AWS console or CLI
  },
  {
    TableName: 'discipline_profils',
    KeySchema: [
      { AttributeName: 'userId',   KeyType: 'HASH' },
      { AttributeName: 'profilId', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId',   AttributeType: 'S' },
      { AttributeName: 'profilId', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'discipline_tasks',
    KeySchema: [
      { AttributeName: 'userId', KeyType: 'HASH' },
      { AttributeName: 'taskId', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId',    AttributeType: 'S' },
      { AttributeName: 'taskId',    AttributeType: 'S' },
      { AttributeName: 'createdAt', AttributeType: 'S' },
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: 'userId-createdAt-index',
        KeySchema: [
          { AttributeName: 'userId',    KeyType: 'HASH' },
          { AttributeName: 'createdAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'discipline_signaux_soir',
    KeySchema: [
      { AttributeName: 'userId', KeyType: 'HASH' },
      { AttributeName: 'date',   KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId', AttributeType: 'S' },
      { AttributeName: 'date',   AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'discipline_confirm_tokens',
    KeySchema: [
      { AttributeName: 'token', KeyType: 'HASH' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'token', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    // TTL attribute: ttl (epoch seconds) — enable via AWS console or CLI
  },
  {
    TableName: 'discipline_task_suggestions',
    KeySchema: [
      { AttributeName: 'userId',       KeyType: 'HASH' },
      { AttributeName: 'suggestionId', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId',       AttributeType: 'S' },
      { AttributeName: 'suggestionId', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    // Pas de GSI : volume faible par design (quelques suggestions par profil).
    // Lues via Query sur userId, filtre en mémoire sur statut/profilId.
  },
  {
    TableName: 'discipline_cercle_events',
    KeySchema: [
      { AttributeName: 'cercle',  KeyType: 'HASH' },
      { AttributeName: 'eventId', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'cercle',  AttributeType: 'S' },
      { AttributeName: 'eventId', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    // Pas de GSI : eventId (SK) est un uuid, pas une date — le tri par
    // datePublication décroissant se fait en mémoire après Query sur
    // `cercle` (volume faible par design, événements écrits à la main par
    // l'admin, même convention que discipline_task_suggestions ci-dessus).
    // Attention : "type" est un mot-clé réservé DynamoDB — ne jamais
    // l'utiliser tel quel dans une UpdateExpression/FilterExpression sans
    // ExpressionAttributeNames (voir lambdas/api/index.js).
  },
  {
    // 1.5.0 — sessions de l'entretien de clarification (spec §2.3).
    TableName: 'discipline_clarifications',
    KeySchema: [
      { AttributeName: 'userId',          KeyType: 'HASH' },
      { AttributeName: 'clarificationId', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'userId',          AttributeType: 'S' },
      { AttributeName: 'clarificationId', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    // TTL attribute: ttl (epoch seconds, 7 jours) — à activer :
    //   aws dynamodb update-time-to-live --table-name discipline_clarifications \
    //     --time-to-live-specification Enabled=true,AttributeName=ttl
  },
];

// 1.5.0 — discipline_profils (schemaless) : title, why, deadline, mainObstacle,
// lever, clarity (vague|correct|precis), clarityBefore, rawInput, clarifiedAt,
// clarityEvaluatedAt, status (active|en_pause|accomplie, synchronisé avec
// actif), lastReviewedAt, lastProgressAt, pausedAt, achievedAt, versions
// (20 dernières), driftCard, driftCardAt, invitationPreciserVueAt.
// nom / objectifEmotionnel ne sont plus écrits (aucune compatibilité 1.3/1.4) :
// title les remplace (posé sur les anciennes par dynamo/evaluate-clarity.js).
// contrainte / contrainteDate = mainObstacle et sa date (fraîcheur, pilotage-soir).
//
// 1.5.0 — discipline_users : onboardingStep (absent = terminé),
// onboardingCompletedAt, freeClarificationId, firstPrioritiesAt,
// clarificationsJour { date, count }, jourRevue (0 = dimanche, défaut),
// rituelJournal { AAAA-MM-JJ: propose|termine } (14 jours), recalculs
// (horodatages, 7 jours).

// discipline_users — nouveaux champs (schemaless, pas de migration requise) :
//   heureNotifMatin         string "HH:mm", défaut "08:00"
//   heureNotifSoir          string "HH:mm", défaut "21:00"
//   heureNotifConfirmation  string "HH:mm", défaut "18:00"
//   phoneNumber             string E.164, optionnel
//   cercle                  string, optionnel — assigné manuellement en DynamoDB
//                           par l'admin (ex: "futurs_proprietaires"). Absent =
//                           aucun cercle, l'utilisateur voit un état vide.
//   dernierCercleVu         string ISO datetime, optionnel — absent tant que
//                           l'utilisateur n'a jamais ouvert l'écran Mon Cercle

async function createTables() {
  const client = new DynamoDBClient({ region: REGION });
  const listRes = await client.send(new ListTablesCommand({}));
  const existing = listRes.TableNames || [];

  for (const def of tables) {
    if (existing.includes(def.TableName)) {
      console.log(`Table ${def.TableName} already exists — skipping`);
      continue;
    }
    await client.send(new CreateTableCommand(def));
    console.log(`Created table ${def.TableName}`);
  }
}

if (require.main === module) {
  createTables().catch(e => { console.error(e); process.exit(1); });
}

module.exports = { tables, createTables };
