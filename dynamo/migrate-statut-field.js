// dynamo/migrate-statut-field.js
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
const TABLE = 'discipline_tasks';

const STATUS_MAP = { active: 'en_cours', done: 'complete' };

async function migrate() {
  const res = await ddb.send(new ScanCommand({ TableName: TABLE }));
  const items = res.Items || [];

  let updated = 0;
  for (const item of items) {
    if (item.statut) continue; // déjà migré, ne pas toucher
    const newStatut = STATUS_MAP[item.status] || 'en_cours'; // défaut prudent si status inconnu
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { userId: item.userId, taskId: item.taskId },
      UpdateExpression: 'SET #st = :s',
      ExpressionAttributeNames: { '#st': 'statut' },
      ExpressionAttributeValues: { ':s': newStatut },
    }));
    updated++;
    console.log(`Migré ${item.taskId}: status="${item.status}" → statut="${newStatut}"`);
  }
  console.log(`Terminé — ${updated} tâches migrées sur ${items.length} scannées.`);
}

migrate().catch(console.error);
