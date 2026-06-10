const { DynamoDBClient }     = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const TABLE  = process.env.DYNAMO_TABLE || 'coaching-immo-users';
const REGION = process.env.AWS_REGION   || 'us-east-1';
const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

async function updateSignal(prenom, signal) {
  const res = await ddb.send(new ScanCommand({
    TableName: TABLE,
    FilterExpression: 'prenom = :p',
    ExpressionAttributeValues: { ':p': prenom },
  }));

  if (!res.Items || res.Items.length === 0) {
    console.error(`❌ Client "${prenom}" non trouvé dans ${TABLE}`);
    process.exit(1);
  }

  const item = res.Items[0];
  await ddb.send(new UpdateCommand({
    TableName: TABLE,
    Key: { userId: item.userId },
    UpdateExpression: 'SET signal_semaine = :s',
    ExpressionAttributeValues: { ':s': signal },
  }));

  console.log(`✅ Signal ${prenom} mis à jour : "${signal}"`);
}

const [, , prenom, ...rest] = process.argv;
const signal = rest.join(' ');

if (!prenom || !signal) {
  console.error('Usage: node update-signal.js <Prenom> "<signal>"');
  process.exit(1);
}

updateSignal(prenom, signal).catch(e => {
  console.error('Erreur:', e.message);
  process.exit(1);
});
