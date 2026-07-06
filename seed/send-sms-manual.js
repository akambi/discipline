'use strict';

const {
  traiterBilanHebdo,
  traiterBilanMensuel,
  getClientsActifs,
} = require('../sms-sender/sms-sender-handler');

const { DynamoDBClient }  = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand } = require('@aws-sdk/lib-dynamodb');

const TABLE  = process.env.DYNAMO_TABLE || 'coaching-immo-users';
const REGION = process.env.AWS_REGION   || 'us-east-1';
const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

async function getClientParPrenom(prenom) {
  const res = await ddb.send(new ScanCommand({
    TableName: TABLE,
    FilterExpression: 'prenom = :p',
    ExpressionAttributeValues: { ':p': prenom },
  }));
  return res.Items?.[0] || null;
}

async function main() {
  const args    = process.argv.slice(2);
  const dryRun  = args.includes('--dry-run');
  const cleaned = args.filter(a => a !== '--dry-run');
  const [cible, type] = cleaned;

  if (!cible || !type) {
    console.error('Usage: node seed/send-sms-manual.js <prenom|tous> <hebdo|mensuel> [--dry-run]');
    process.exit(1);
  }

  if (!['hebdo', 'mensuel'].includes(type)) {
    console.error(`Type inconnu : "${type}". Utiliser "hebdo" ou "mensuel".`);
    process.exit(1);
  }

  const traiter = type === 'hebdo' ? traiterBilanHebdo : traiterBilanMensuel;

  let clients;
  if (cible === 'tous') {
    clients = await getClientsActifs();
    if (clients.length === 0) {
      console.log('Aucun client actif avec téléphone trouvé.');
      return;
    }
  } else {
    const client = await getClientParPrenom(cible);
    if (!client) {
      console.error(`❌ Client "${cible}" non trouvé.`);
      process.exit(1);
    }
    clients = [client];
  }

  for (const client of clients) {
    await traiter(client, { dryRun });
  }
}

main().catch((e) => {
  console.error(`❌ Erreur : ${e.message}`);
  process.exit(1);
});
