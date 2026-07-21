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
];

// discipline_users — nouveaux champs (schemaless, pas de migration requise) :
//   heureNotifMatin         string "HH:mm", défaut "08:00"
//   heureNotifSoir          string "HH:mm", défaut "21:00"
//   heureNotifConfirmation  string "HH:mm", défaut "18:00"
//   phoneNumber             string E.164, optionnel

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
