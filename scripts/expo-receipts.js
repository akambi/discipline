#!/usr/bin/env node
'use strict';

/**
 * Diagnostic des notifications push : lit les tickets Expo loggés par les
 * Lambdas de rappels dans CloudWatch, puis interroge l'API Expo getReceipts
 * pour voir ce que FCM / APNs ont réellement répondu (InvalidCredentials,
 * DeviceNotRegistered, MismatchSenderId…). Les receipts restent disponibles
 * environ 24 h après l'envoi.
 *
 * Usage : node scripts/expo-receipts.js [--hours=24] [--lambda=discipline-push-confirmation]
 * Prérequis : AWS CLI configurée (lecture CloudWatch Logs, us-east-1).
 */

const { execFileSync } = require('child_process');

const args   = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')));
const hours  = Number(args.hours || 24);
const region = args.region || 'us-east-1';
const lambdas = args.lambda
  ? [args.lambda]
  : ['discipline-push-morning', 'discipline-push-reminder', 'discipline-push-confirmation', 'discipline-push-evening'];

const TICKET_ID_RE = /id: '([0-9a-f-]{36})'/g;

function ticketIds(lambda) {
  const start = Date.now() - hours * 3600e3;
  const out = execFileSync('aws', [
    'logs', 'filter-log-events', '--region', region,
    '--log-group-name', `/aws/lambda/${lambda}`,
    '--start-time', String(start),
    '--filter-pattern', '"push(es)"',
    '--query', 'events[].message', '--output', 'json',
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const ids = [];
  for (const msg of JSON.parse(out)) for (const m of msg.matchAll(TICKET_ID_RE)) ids.push(m[1]);
  return ids;
}

async function receipts(ids) {
  const all = {};
  for (let i = 0; i < ids.length; i += 1000) {
    const res = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ids: ids.slice(i, i + 1000) }),
    });
    Object.assign(all, (await res.json()).data || {});
  }
  return all;
}

(async () => {
  for (const lambda of lambdas) {
    const ids = ticketIds(lambda);
    const data = ids.length ? await receipts(ids) : {};
    const counts = {};
    const errors = [];
    for (const id of ids) {
      const r = data[id];
      const key = !r ? 'expiré/inconnu' : r.status === 'ok' ? 'ok' : (r.details?.error || 'error');
      counts[key] = (counts[key] || 0) + 1;
      if (r && r.status !== 'ok') errors.push({ id, error: r.details?.error, message: r.message });
    }
    console.log(`\n== ${lambda} (${hours} h) : ${ids.length} ticket(s)`);
    console.log(counts);
    for (const e of errors.slice(0, 20)) console.log('  ', e);
  }
})().catch(e => { console.error(e); process.exit(1); });
