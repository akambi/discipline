'use strict';

const { DynamoDBClient }  = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const TABLE  = process.env.DYNAMO_TABLE || 'coaching-immo-users';
const REGION = process.env.AWS_REGION   || 'us-east-1';
const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function validerTelephone(tel) {
  if (!/^\+\d{10,15}$/.test(tel)) {
    throw new Error(`Format invalide : ${tel}. Utiliser E.164 ex: +15141234567`);
  }
  return tel;
}

async function updateTelephone(prenom, telephone) {
  validerTelephone(telephone);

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
    UpdateExpression: 'SET telephone = :t',
    ExpressionAttributeValues: { ':t': telephone },
  }));

  console.log(`✅ Téléphone ${prenom} mis à jour : ${telephone}`);
}

const [,, prenom, telephone] = process.argv;

if (!prenom || !telephone) {
  console.error('Usage: node seed/update-telephone.js <prenom> <telephone>');
  console.error('Exemple: node seed/update-telephone.js Betty +15141234567');
  process.exit(1);
}

updateTelephone(prenom, telephone).catch((e) => {
  console.error(`❌ Erreur : ${e.message}`);
  process.exit(1);
});
