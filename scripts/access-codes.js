#!/usr/bin/env node
'use strict';

/**
 * Codes d'accès partenaires (clubs) — table discipline_access_codes.
 * Voir docs/spec-codes-partenaires.md. L'activation se fait sur
 * https://pilotage.akambi.com/club (jamais dans l'app).
 *
 * Usage :
 *   node scripts/access-codes.js create --code ENERGIE-NOV26 --label "Énergie Cardio Plateau" --type gym \
 *        --days 30 --valid-until 2027-01-31 [--valid-from 2026-12-01] [--max 200] [--note "…"]
 *   node scripts/access-codes.js list
 *   node scripts/access-codes.js stats --code ENERGIE-NOV26
 *   node scripts/access-codes.js disable --code ENERGIE-NOV26
 *   node scripts/access-codes.js enable  --code ENERGIE-NOV26
 *   node scripts/access-codes.js extend  --code ENERGIE-NOV26 --valid-until 2027-03-31
 *   node scripts/access-codes.js qr      --code ENERGIE-NOV26 [--out affiche.png]
 *   Ajouter --dry-run pour voir ce qui serait écrit (create, disable, enable, extend).
 *
 * Les dates sont des jours en heure de Montréal : --valid-until 2027-01-31
 * = jusqu'au 31/01/2027 23:59:59 ; --valid-from 2026-12-01 = dès 00:00:00.
 * Prolonger un utilisateur précis : node dynamo/set-complimentary.js --on --until …
 */

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { endOfLocalDay, addDays, formatDayMonth } = require('../lambdas/auth/localTime');
const { storeActive } = require('../lambdas/api/premium');

const REGION      = process.env.DYNAMODB_REGION    || 'us-east-1';
const TABLE_CODES = process.env.TABLE_ACCESS_CODES || 'discipline_access_codes';
const TABLE_USERS = process.env.TABLE_USERS        || 'discipline_users';
const CLUB_URL    = process.env.CLUB_URL           || 'https://pilotage.akambi.com/club';
const ADMIN_TZ    = 'America/Montreal';

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,31}$/;
const TYPES   = { gym: 'gym', association: 'association', ecole: 'ecole', 'école': 'ecole', autre: 'autre' };
const DAY_MS  = 86400e3;

let ddb;
function client() {
  if (!ddb) ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
  return ddb;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { command, dryRun: false };
  const valued = { '--code': 'code', '--label': 'label', '--type': 'type', '--days': 'days', '--valid-until': 'validUntil',
    '--valid-from': 'validFrom', '--max': 'max', '--note': 'note', '--out': 'out' };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (valued[a]) {
      if (rest[i + 1] === undefined) throw new Error(`Valeur manquante pour ${a}`);
      args[valued[a]] = rest[++i];
    } else throw new Error(`Argument inconnu : ${a}`);
  }
  if (args.code !== undefined) args.code = String(args.code).toUpperCase().replace(/\s+/g, '');
  return args;
}

function requireCode(args) {
  if (!args.code || !CODE_RE.test(args.code)) {
    throw new Error('--code requis : lettres majuscules, chiffres et tirets, 3 à 32 caractères (ex. ENERGIE-NOV26)');
  }
  return args.code;
}

function startOfLocalDay(dateStr, tz = ADMIN_TZ) {
  return new Date(Date.parse(endOfLocalDay(addDays(dateStr, -1), tz)) + 1000).toISOString();
}

/** Item DynamoDB d'un nouveau code, validé. */
function buildCodeItem(args, now = Date.now()) {
  const code  = requireCode(args);
  const label = String(args.label || '').trim();
  if (!label || label.length > 80) throw new Error('--label requis (80 caractères au plus)');
  const partnerType = TYPES[String(args.type || '').toLowerCase()];
  if (!partnerType) throw new Error('--type requis : gym, association, ecole ou autre');
  const days = Number(args.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--days requis : entier de 1 à 365');
  if (!args.validUntil) throw new Error('--valid-until AAAA-MM-JJ requis');
  const validUntil = endOfLocalDay(args.validUntil, ADMIN_TZ);
  const nowIso     = new Date(now).toISOString();
  const validFrom  = args.validFrom ? startOfLocalDay(args.validFrom) : nowIso;
  if (Date.parse(validUntil) <= now) throw new Error('--valid-until doit être dans le futur');
  if (Date.parse(validUntil) <= Date.parse(validFrom)) throw new Error('--valid-until doit être après --valid-from');

  const item = {
    code, label, partnerType, durationDays: days, validFrom, validUntil,
    redemptionCount: 0, active: true, createdAt: nowIso, updatedAt: nowIso,
  };
  if (args.max !== undefined) {
    const max = Number(args.max);
    if (!Number.isInteger(max) || max < 1) throw new Error('--max : entier positif');
    item.maxRedemptions = max;
  }
  if (args.note) item.note = String(args.note);
  return item;
}

/** État lisible d'un code. */
function codeStatus(item, now = Date.now()) {
  if (item.active !== true) return 'inactif';
  if (Date.parse(item.validFrom) > now) return 'pas encore ouvert';
  if (Date.parse(item.validUntil) < now) return 'expiré';
  if (Number.isInteger(item.maxRedemptions) && (item.redemptionCount || 0) >= item.maxRedemptions) return 'complet';
  return 'actif';
}

/** Agrégats d'un code à partir des utilisateurs qui l'ont activé. */
function computeStats(users, now = Date.now()) {
  const s = {
    activations: users.length, newAccounts: 0, existingAccounts: 0,
    connected: 0, neverConnected: 0, active7d: 0, activeJ7: 0, eligibleJ7: 0,
    complimentaryOngoing: 0, trial: 0, paying: 0,
  };
  for (const u of users) {
    const club = u.createdVia === 'club';
    if (club) s.newAccounts++; else s.existingAccounts++;
    // Un compte non créé par /club a été créé à sa première connexion.
    if (u.firstLoginAt || !club) s.connected++; else s.neverConnected++;
    const seen = Date.parse(u.lastSeenAt || '');
    if (Number.isFinite(seen) && seen >= now - 7 * DAY_MS) s.active7d++;
    const redeemed = Date.parse(u.acquisition?.redeemedAt || '');
    if (Number.isFinite(redeemed) && redeemed + 7 * DAY_MS <= now) {
      s.eligibleJ7++;
      if (Number.isFinite(seen) && seen >= redeemed + 7 * DAY_MS) s.activeJ7++;
    }
    if (Date.parse(u.complimentaryUntil || '') > now) s.complimentaryOngoing++;
    if (storeActive(u, now)) {
      if (u.abonnement.isTrial) s.trial++; else s.paying++;
    }
  }
  return s;
}

function clubUrl(code) {
  return `${CLUB_URL}?code=${encodeURIComponent(code)}`;
}

function fmtDay(iso) {
  return iso ? formatDayMonth(iso, ADMIN_TZ, true) : '—';
}

async function scanAll(params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await client().send(new ScanCommand({ ...params, ExclusiveStartKey }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function getCode(code) {
  const res = await client().send(new GetCommand({ TableName: TABLE_CODES, Key: { code } }));
  return res.Item || null;
}

async function cmdCreate(args) {
  const item = buildCodeItem(args);
  if (args.dryRun) {
    console.log('[dry-run] Code qui serait créé :');
    console.log(JSON.stringify(item, null, 2));
    return;
  }
  try {
    await client().send(new PutCommand({ TableName: TABLE_CODES, Item: item, ConditionExpression: 'attribute_not_exists(code)' }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') throw new Error(`Le code ${item.code} existe déjà`);
    throw e;
  }
  console.log(`✓ Code ${item.code} créé : ${item.label} (${item.partnerType}), ${item.durationDays} jours d'accès,`
    + ` utilisable du ${fmtDay(item.validFrom)} au ${fmtDay(item.validUntil)}`
    + (item.maxRedemptions ? `, ${item.maxRedemptions} activations au plus` : ''));
  console.log(`  Lien : ${clubUrl(item.code)}`);
  console.log(`  QR   : node scripts/access-codes.js qr --code ${item.code}`);
}

async function cmdList() {
  const items = await scanAll({ TableName: TABLE_CODES });
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  console.log(`${items.length} code(s) :`);
  for (const c of items) {
    const count = `${c.redemptionCount || 0}${c.maxRedemptions ? `/${c.maxRedemptions}` : ''}`;
    console.log(`  ${c.code.padEnd(18)} ${codeStatus(c).padEnd(17)} ${count.padStart(9)} activations  `
      + `${fmtDay(c.validFrom)} → ${fmtDay(c.validUntil)}  ${c.durationDays} j  ${c.label} (${c.partnerType})`);
  }
}

async function cmdStats(args) {
  const code = requireCode(args);
  const item = await getCode(code);
  if (!item) throw new Error(`Code inconnu : ${code}`);
  const users = await scanAll({
    TableName: TABLE_USERS,
    FilterExpression: 'acquisition.#c = :c',
    ExpressionAttributeNames: { '#c': 'code' },
    ExpressionAttributeValues: { ':c': code },
  });
  const s = computeStats(users);
  const pct = (n, d) => (d ? ` (${Math.round((100 * n) / d)} %)` : '');
  console.log(`${code} — ${item.label} (${item.partnerType}), ${codeStatus(item)}, ${fmtDay(item.validFrom)} → ${fmtDay(item.validUntil)}`);
  console.log(`  Activations                 : ${s.activations} (compteur du code : ${item.redemptionCount || 0}${item.maxRedemptions ? `/${item.maxRedemptions}` : ''})`);
  console.log(`    comptes créés par /club   : ${s.newAccounts}`);
  console.log(`    comptes existants         : ${s.existingAccounts}`);
  console.log(`  Connectés au moins une fois : ${s.connected}${pct(s.connected, s.activations)}`);
  console.log(`  Jamais connectés            : ${s.neverConnected}`);
  console.log(`  Actifs (vus depuis 7 jours) : ${s.active7d}${pct(s.active7d, s.activations)}`);
  console.log(`  Actifs à J7                 : ${s.activeJ7} sur ${s.eligibleJ7} activés il y a 7 jours ou plus${pct(s.activeJ7, s.eligibleJ7)}`);
  console.log(`  Accès offert en cours       : ${s.complimentaryOngoing}`);
  console.log(`  En essai gratuit            : ${s.trial}`);
  console.log(`  Abonnés payants             : ${s.paying}${pct(s.paying, s.activations)}`);
}

async function updateCode(args, update, message) {
  const code = requireCode(args);
  if (args.dryRun) {
    console.log(`[dry-run] ${code} : ${message}`);
    return;
  }
  try {
    await client().send(new UpdateCommand({
      TableName: TABLE_CODES,
      Key: { code },
      ConditionExpression: 'attribute_exists(code)',
      ...update,
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') throw new Error(`Code inconnu : ${code}`);
    throw e;
  }
  console.log(`✓ ${code} : ${message}`);
}

function cmdActive(args, value) {
  return updateCode(args, {
    UpdateExpression: 'SET active = :v, updatedAt = :now',
    ExpressionAttributeValues: { ':v': value, ':now': new Date().toISOString() },
  }, value ? 'réactivé' : 'désactivé (les accès déjà accordés sont conservés)');
}

function cmdExtend(args) {
  if (!args.validUntil) throw new Error('--valid-until AAAA-MM-JJ requis');
  const validUntil = endOfLocalDay(args.validUntil, ADMIN_TZ);
  if (Date.parse(validUntil) <= Date.now()) throw new Error('--valid-until doit être dans le futur');
  return updateCode(args, {
    UpdateExpression: 'SET validUntil = :u, updatedAt = :now',
    ExpressionAttributeValues: { ':u': validUntil, ':now': new Date().toISOString() },
  }, `utilisable jusqu'au ${fmtDay(validUntil)} (la durée des accès déjà accordés ne change pas)`);
}

async function cmdQr(args) {
  const code = requireCode(args);
  if (!(await getCode(code))) throw new Error(`Code inconnu : ${code}`);
  const QRCode = require('qrcode');
  const out = args.out || `qr-${code}.png`;
  const url = clubUrl(code);
  await QRCode.toFile(out, url, { type: 'png', width: 1024, margin: 4, errorCorrectionLevel: 'M' });
  console.log(`✓ ${out} → ${url}`);
}

const USAGE = 'Usage : node scripts/access-codes.js (create|list|stats|disable|enable|extend|qr) [options] — voir l\'en-tête du fichier';

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  switch (args.command) {
    case 'create':  return cmdCreate(args);
    case 'list':    return cmdList();
    case 'stats':   return cmdStats(args);
    case 'disable': return cmdActive(args, false);
    case 'enable':  return cmdActive(args, true);
    case 'extend':  return cmdExtend(args);
    case 'qr':      return cmdQr(args);
    default:
      console.error(USAGE);
      process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch(e => { console.error(e.message || e); process.exit(1); });
}

module.exports = { parseArgs, buildCodeItem, codeStatus, computeStats, clubUrl, startOfLocalDay };
