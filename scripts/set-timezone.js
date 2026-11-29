#!/usr/bin/env node
'use strict';

/**
 * Corrige le fuseau horaire (`timezone`) de quelques utilisateurs de
 * discipline_users, repérés par email.
 *
 * Usage :
 *   node scripts/set-timezone.js Europe/Paris a@x.com b@y.com           (simulation)
 *   node scripts/set-timezone.js Europe/Paris a@x.com b@y.com --apply   (écrit)
 *
 * Simulation par défaut : affiche pour chaque email le fuseau actuel et le
 * fuseau cible, sans rien écrire.
 * --apply : écrit `timezone` = fuseau cible et `timezoneSource` = auto, puis
 * replanifie les rappels si besoin (aucune planification figée à ce jour :
 * les Lambdas push relisent le fuseau à chaque passage, voir
 * lambdas/api/timezone.js). Aucun autre champ, aucun autre utilisateur.
 * Chaque modification est journalisée (JSON sur stdout).
 */

const path = require('path');
const apiDir = path.join(__dirname, '..', 'lambdas', 'api');
// Même instance du SDK que le module partagé (lambdas/api/node_modules).
const { DynamoDBClient }                        = require(require.resolve('@aws-sdk/client-dynamodb', { paths: [apiDir] }));
const { DynamoDBDocumentClient, QueryCommand }  = require(require.resolve('@aws-sdk/lib-dynamodb', { paths: [apiDir] }));
const { canonicalTimezone, applyTimezone }      = require(path.join(apiDir, 'timezone'));

const REGION      = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS = process.env.TABLE_USERS     || 'discipline_users';

function parseArgs(argv) {
  const apply  = argv.includes('--apply');
  const rest   = argv.filter(a => a !== '--apply');
  const unknown = rest.filter(a => a.startsWith('--'));
  if (unknown.length) throw new Error(`Option inconnue : ${unknown.join(', ')}`);
  const [tzArg, ...emailArgs] = rest;
  if (!tzArg) throw new Error('Usage : node scripts/set-timezone.js <Fuseau/IANA> email1 [email2 ...] [--apply]');
  const timezone = canonicalTimezone(tzArg);
  if (!timezone) throw new Error(`Fuseau IANA invalide : ${tzArg}`);
  const emails = [...new Set(emailArgs.map(e => String(e).trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) throw new Error('Au moins un email requis');
  const bad = emails.filter(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad.length) throw new Error(`Email invalide : ${bad.join(', ')}`);
  return { timezone, emails, apply };
}

async function findUsersByEmail(ddb, email) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE_USERS,
    IndexName: 'email-index',
    KeyConditionExpression: 'email = :e',
    ExpressionAttributeValues: { ':e': email },
  }));
  return res.Items || [];
}

function log(entry) {
  console.log(JSON.stringify({ type: 'set_timezone', ts: new Date().toISOString(), ...entry }));
}

async function run({ timezone, emails, apply }, ddb) {
  const summary = { updated: 0, unchanged: 0, notFound: 0, wouldUpdate: 0 };
  console.log(apply ? `Mode --apply : fuseau cible ${timezone}` : `Simulation (ajoute --apply pour écrire) : fuseau cible ${timezone}`);

  for (const email of emails) {
    const users = await findUsersByEmail(ddb, email);
    if (users.length === 0) {
      log({ email, result: 'not_found' });
      summary.notFound++;
      continue;
    }
    for (const user of users) {
      const current = { timezone: user.timezone ?? null, timezoneSource: user.timezoneSource ?? null };
      if (current.timezone === timezone && current.timezoneSource === 'auto') {
        log({ email, userId: user.userId, result: 'unchanged', timezone });
        summary.unchanged++;
        continue;
      }
      if (!apply) {
        log({ email, userId: user.userId, result: 'dry_run', from: current, to: { timezone, timezoneSource: 'auto' } });
        summary.wouldUpdate++;
        continue;
      }
      const res = await applyTimezone(ddb, TABLE_USERS, user.userId, timezone, 'auto');
      log({ email, userId: user.userId, result: res.changed ? 'updated' : 'not_found', from: current, to: { timezone, timezoneSource: 'auto' } });
      if (res.changed) summary.updated++; else summary.notFound++;
    }
  }
  console.log(JSON.stringify({ type: 'set_timezone_summary', apply, timezone, ...summary }));
  return summary;
}

if (require.main === module) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
  run(args, ddb).catch(e => { console.error(e); process.exit(1); });
}

module.exports = { parseArgs, run };
