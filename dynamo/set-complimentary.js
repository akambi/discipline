#!/usr/bin/env node
'use strict';

/**
 * Accès Premium offert : champs `complimentary` (permanent, testeurs bêta) et
 * `complimentaryUntil` (durée limitée, codes partenaires) de discipline_users.
 * Voir isPremium dans les Lambdas. Les autres champs ne sont jamais modifiés.
 *
 * Usage :
 *   node dynamo/set-complimentary.js --on  --email a@b.com [--email c@d.com ...]
 *   node dynamo/set-complimentary.js --on  --until 2027-01-31 [--label "Club"] --email a@b.com
 *        (accès jusqu'au 31/01/2027 23:59:59 heure locale de l'utilisateur ;
 *         sert aussi à prolonger un utilisateur venu d'un code partenaire)
 *   node dynamo/set-complimentary.js --off --email a@b.com   (retire les deux formes d'accès offert)
 *   node dynamo/set-complimentary.js --on  --file emails.txt     (une adresse par ligne)
 *   node dynamo/set-complimentary.js --list
 *   Ajouter --dry-run pour voir ce qui serait fait sans rien écrire.
 */

const fs = require('fs');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, UpdateCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');

const { endOfLocalDay } = require('../lambdas/auth/localTime');

const REGION      = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_USERS = process.env.TABLE_USERS     || 'discipline_users';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

function parseArgs(argv) {
  const args = { emails: [], on: false, off: false, list: false, dryRun: false, until: null, label: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--on') args.on = true;
    else if (a === '--off') args.off = true;
    else if (a === '--list') args.list = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--email') args.emails.push(argv[++i]);
    else if (a === '--until') {
      args.until = argv[++i];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args.until || '')) throw new Error('--until attend une date AAAA-MM-JJ');
      endOfLocalDay(args.until); // valide la date
    } else if (a === '--label') args.label = String(argv[++i] || '').trim() || null;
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

async function list(now = Date.now()) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE_USERS,
      FilterExpression: 'complimentary = :t OR attribute_exists(complimentaryUntil)',
      ExpressionAttributeValues: { ':t': true },
      ProjectionExpression: 'email, userId, complimentary, complimentaryUntil, complimentaryLabel',
      ExclusiveStartKey,
    }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  items.sort((a, b) => String(a.email).localeCompare(String(b.email)));
  const permanent = items.filter(u => u.complimentary === true);
  const limited   = items.filter(u => u.complimentary !== true);
  console.log(`${permanent.length} utilisateur(s) avec accès offert permanent :`);
  for (const u of permanent) console.log(`  ${u.email}  (${u.userId})`);
  console.log(`${limited.length} utilisateur(s) avec accès offert à durée limitée :`);
  for (const u of limited) {
    const state = Date.parse(u.complimentaryUntil) > now ? 'en cours' : 'expiré';
    console.log(`  ${u.email}  jusqu'au ${String(u.complimentaryUntil).slice(0, 10)} (${state})${u.complimentaryLabel ? `  ${u.complimentaryLabel}` : ''}  (${u.userId})`);
  }
}

// Mise à jour à appliquer à un utilisateur, ou null s'il est déjà dans l'état demandé.
function planUpdate(u, { value, until, label }, now = new Date().toISOString()) {
  if (value && until) {
    if (u.complimentary === true) return { skip: 'permanent' };
    const iso = endOfLocalDay(until, u.timezone || 'America/Montreal');
    if (u.complimentaryUntil === iso && (!label || u.complimentaryLabel === label)) return null;
    return {
      UpdateExpression: `SET complimentaryUntil = :u, complimentaryUpdatedAt = :now${label ? ', complimentaryLabel = :l' : ''}`,
      ExpressionAttributeValues: { ':u': iso, ':now': now, ...(label ? { ':l': label } : {}) },
    };
  }
  if (value) {
    if (u.complimentary === true) return null;
    return { UpdateExpression: 'SET complimentary = :t, complimentaryUpdatedAt = :now', ExpressionAttributeValues: { ':t': true, ':now': now } };
  }
  if (u.complimentary !== true && !u.complimentaryUntil) return null;
  return {
    UpdateExpression: 'REMOVE complimentary, complimentaryUntil, complimentaryLabel SET complimentaryUpdatedAt = :now',
    ExpressionAttributeValues: { ':now': now },
  };
}

async function setFlag(emails, value, dryRun, opts = {}) {
  const summary = { updated: [], unchanged: [], unknown: [], permanent: [] };
  for (const email of emails) {
    const users = await findUsersByEmail(email);
    if (users.length === 0) { summary.unknown.push(email); continue; }
    for (const u of users) {
      const plan = planUpdate(u, { value, until: opts.until, label: opts.label });
      if (!plan) { summary.unchanged.push(email); continue; }
      if (plan.skip) { summary.permanent.push(email); continue; }
      if (!dryRun) {
        await ddb.send(new UpdateCommand({
          TableName: TABLE_USERS,
          Key: { userId: u.userId },
          ConditionExpression: 'attribute_exists(userId)',
          ...plan,
        }));
      }
      summary.updated.push(email);
    }
  }
  if (summary.permanent.length) {
    console.log(`Accès permanent déjà présent, --until ignoré : ${summary.permanent.length}`);
    for (const e of summary.permanent) console.log(`  ! ${e}`);
  }
  const verb = value ? (opts.until ? `activé jusqu'au ${opts.until}` : 'activé') : 'désactivé';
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
    console.error('Usage : node dynamo/set-complimentary.js (--on [--until AAAA-MM-JJ] [--label "…"] | --off) --email <email> [...] [--dry-run] | --list');
    process.exit(1);
  }
  if (args.until && !args.on) {
    console.error('--until s\'utilise avec --on');
    process.exit(1);
  }
  const summary = await setFlag(args.emails, args.on, args.dryRun, { until: args.until, label: args.label });
  if (summary.unknown.length) process.exitCode = 2;
}

if (require.main === module) {
  main().catch(e => { console.error(e.message || e); process.exit(1); });
}

module.exports = { parseArgs, setFlag, planUpdate };
