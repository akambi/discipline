// Ajoute les messages de rappel de cadrage (vendredi/mensuel) qui remplacent
// le bilan vocal Alexa — le bilan lui-même se fait désormais par SMS/notification.
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const TABLE  = process.env.DYNAMO_MESSAGES_TABLE || 'coaching-immo-discipline-messages';
const ddb    = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }));

const ITEMS = [
  {
    mode:  'global',
    type:  'vendredi_rappel',
    texte: `Bonjour {{prenom}}. C'est le dernier jour de la semaine. Avant de terminer ta semaine, vérifie que tu as respecté tes engagements. Dans quelques heures, tu recevras ton bilan par SMS. Réponds aux questions et fais le point sur ta progression. Le système fonctionne uniquement si tu restes engagé. Ne casse pas le système. Bon vendredi.`,
  },
  {
    mode:  'global',
    type:  'mensuel_rappel',
    texte: `Bonjour {{prenom}}. Le mois se termine. Avant de le clôturer, vérifie que tu as respecté tes engagements. Dans quelques heures, tu recevras ton bilan mensuel par SMS. Réponds aux questions et fais le point sur ta progression. Le système fonctionne uniquement si tu restes engagé. Ne casse pas le système. Bonne journée.`,
  },
];

async function update() {
  for (const item of ITEMS) {
    await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
    console.log(`✅ ${item.mode} / ${item.type} mis à jour`);
  }
}
update().catch(console.error);
