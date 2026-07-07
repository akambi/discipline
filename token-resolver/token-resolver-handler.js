'use strict';

const { DynamoDBClient }     = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const TABLE_TOKENS = process.env.DYNAMO_TOKENS_TABLE || 'coaching-immo-tokens';
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const CORS_ORIGIN = 'https://bilan.reussiraletranger.com';

const headers = {
  'Access-Control-Allow-Origin':  CORS_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  const token = event.queryStringParameters?.t;

  if (!token || !/^[a-f0-9]{6}$/.test(token)) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Token invalide' }),
    };
  }

  const res = await ddb.send(new GetCommand({
    TableName: TABLE_TOKENS,
    Key: { token },
  }));

  if (!res.Item) {
    return {
      statusCode: 404,
      headers,
      body: JSON.stringify({ error: 'Lien expiré ou invalide' }),
    };
  }

  const now = Math.floor(Date.now() / 1000);
  if (res.Item.ttl && res.Item.ttl < now) {
    return {
      statusCode: 410,
      headers,
      body: JSON.stringify({ error: 'Ce lien a expiré. Contacte ton coach.' }),
    };
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify(res.Item),
  };
};
