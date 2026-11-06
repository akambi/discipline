#!/usr/bin/env node
'use strict';

/**
 * Accès Premium offert (testeurs bêta) : champ `complimentary` de discipline_users.
 * Un utilisateur complimentary a accès à tout sans achat (voir isPremium dans
 * les Lambdas). Les autres champs de la ligne ne sont jamais modifiés.
 *
 * Usage :
 *   node dynamo/set-complimentary.js --on  --email a@b.com [--email c@d.com ...]
 *   node dynamo/set-complimentary.js --off --email a@b.com
 *   node dynamo/set-complimentary.js --on  --file emails.txt     (une adresse par ligne)
 *   node dynamo/set-complimentary.js --list
 *   Ajouter --dry-run pour voir ce qui serait fait sans rien écrire.
 */

const fs = require('fs');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, UpdateCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');

const REGION      = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS = process.env.TABLE_USERS     || 'discipline_users';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function parseArgs(argv) {
  const args = { emails: [], on: false, off: false, list: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--on') args.on = true;
    else if (a === '--off') args.off = true;
    else if (a === '--list') args.list = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--email') args.emails.push(argv[++i]);
    else if (a === '--file') {
      args.emails.push(...fs.readFileSync(argv[++i], 'utf8').split(/\r?\n/));
    } else throw new Error(`Argument inconnu : ${a}`);
  }
  args.emails = [...new Set(args.emails.map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
  return args;
}

async function findUsersByEmail(email) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_USERS,
    IndexName: 'email-index',
    KeyConditionExpression: 'email = :e',
    ExpressionAttributeValues: { ':e': email },
  }));
  return res.Items || [];
}

async function list() {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE_USERS,
      FilterExpression: 'complimentary = :t',
      ExpressionAttributeValues: { ':t': true },
      ProjectionExpression: 'email, userId',
      ExclusiveStartKey,
    }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  items.sort((a, b) => String(a.email).localeCompare(String(b.email)));
  console.log(`${items.length} utilisateur(s) avec accès offert :`);
  for (const u of items) console.log(`  ${u.email}  (${u.userId})`);
}

async function setFlag(emails, value, dryRun) {
  const summary = { updated: [], unchanged: [], unknown: [] };
  for (const email of emails) {
    const users = await findUsersByEmail(email);
    if (users.length === 0) { summary.unknown.push(email); continue; }
    for (const u of users) {
      if ((u.complimentary === true) === value) { summary.unchanged.push(email); continue; }
      if (!dryRun) {
        await ddb.send(new UpdateCommand({
          TableName: TABLE_USERS,
          Key: { userId: u.userId },
          ConditionExpression: 'attribute_exists(userId)',
          UpdateExpression: value
            ? 'SET complimentary = :t, complimentaryUpdatedAt = :now'
            : 'REMOVE complimentary SET complimentaryUpdatedAt = :now',
          ExpressionAttributeValues: value
            ? { ':t': true, ':now': new Date().toISOString() }
            : { ':now': new Date().toISOString() },
        }));
      }
      summary.updated.push(email);
    }
  }
  const verb = value ? 'activé' : 'désactivé';
  const prefix = dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}Accès offert ${verb} : ${summary.updated.length}`);
  for (const e of summary.updated) console.log(`  ✓ ${e}`);
  if (summary.unchanged.length) {
    console.log(`Déjà dans cet état : ${summary.unchanged.length}`);
    for (const e of summary.unchanged) console.log(`  = ${e}`);
  }
  if (summary.unknown.length) {
    console.log(`Aucun compte pour : ${summary.unknown.length} (l'utilisateur doit s'être connecté une première fois)`);
    for (const e of summary.unknown) console.log(`  ✗ ${e}`);
  }
  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.list) return list();
  if (args.on === args.off || args.emails.length === 0) {
    console.error('Usage : node dynamo/set-complimentary.js (--on|--off) --email <email> [...] [--dry-run] | --list');
    process.exit(1);
  }
  const summary = await setFlag(args.emails, args.on, args.dryRun);
  if (summary.unknown.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch(e => { console.error(e.message || e); process.exit(1); });
}

module.exports = { parseArgs, setFlag };
