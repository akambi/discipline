// dynamo/migrate-dateCompletion.js
const { DynamoDBClient, ScanCommand, UpdateItemCommand } = require('@aws-sdk/client-dynamodb');

const client = new DynamoDBClient({ region: 'us-east-1' });
const TABLE = 'discipline_tasks';

async function migrate() {
  const res = await client.send(new ScanCommand({ TableName: TABLE }));
  const items = res.Items || [];

  let fixed = 0;
  let alreadyOk = 0;
  let noAttribute = 0;

  for (const item of items) {
    const dc = item.dateCompletion;
    const userId = item.userId.S;
    const taskId = item.taskId.S;

    if (!dc) {
      noAttribute++;
      continue; // pas de champ du tout, rien à faire
    }

    const isLiteralNullString = dc.S === 'null';
    const isEmptyString       = dc.S === '';
    const isRealNullType      = dc.NULL === true;

    if (isRealNullType) {
      alreadyOk++;
      continue; // déjà correct, ne pas toucher
    }

    if (isLiteralNullString || isEmptyString) {
      await client.send(new UpdateItemCommand({
        TableName: TABLE,
        Key: { userId: { S: userId }, taskId: { S: taskId } },
        UpdateExpression: 'REMOVE dateCompletion',
      }));
      fixed++;
      console.log(`Corrigé ${taskId}: dateCompletion="${dc.S}" → attribut retiré`);
      continue;
    }

    // Sinon, c'est une vraie date ISO valide — on ne touche pas
    alreadyOk++;
  }

  console.log(`\nTerminé — ${fixed} corrigés, ${alreadyOk} déjà corrects, ${noAttribute} sans le champ, sur ${items.length} tâches scannées.`);
}

migrate().catch(console.error);

