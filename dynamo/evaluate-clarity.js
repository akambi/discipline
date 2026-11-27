#!/usr/bin/env node
'use strict';

/**
 * 1.5.0 — migration des réalisations existantes (spec §3).
 * - `title` posé depuis nom / objectifEmotionnel quand il manque (la 1.5.0
 *   n'écrit plus ces deux champs et ne garde aucune compatibilité 1.3/1.4) ;
 * - une évaluation de clarté par réalisation sans `clarity` (modèle
 *   CLARITY_MODEL, défaut claude-haiku-5-5), sur titre + contrainte : pose
 *   clarity, clarityBefore, clarityEvaluatedAt.
 * Aucune autre donnée modifiée.
 *
 * Usage :
 *   ANTHROPIC_API_KEY=… node dynamo/evaluate-clarity.js            (dry-run : évalue et affiche, n'écrit rien)
 *   ANTHROPIC_API_KEY=… node dynamo/evaluate-clarity.js --apply    (écrit)
 *   Options : --user=<userId> (un seul utilisateur), --force (réévalue aussi celles qui ont déjà une clarté)
 */

const { DynamoDBClient } = require('../lambdas/api/node_modules/@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('../lambdas/api/node_modules/@aws-sdk/lib-dynamodb');
const { evaluateClarity } = require('../lambdas/api/clarify');

const REGION        = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE_PROFILS = process.env.TABLE_PROFILS   || 'discipline_profils';

const args  = process.argv.slice(2);
const APPLY = args.includes('--apply');
const FORCE = args.includes('--force');
const USER  = (args.find(a => a.startsWith('--user=')) || '').split('=')[1] || null;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY manquante'); process.exit(1); }
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE_PROFILS, ExclusiveStartKey,
      ...(USER ? { FilterExpression: 'userId = :u', ExpressionAttributeValues: { ':u': USER } } : {}),
    }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  const titleOf = p => (p.title || p.nom || p.objectifEmotionnel || p.profilId.replace(/_/g, ' ')).trim();
  const todo = items.filter(p => FORCE || !p.clarity || !p.title);
  console.log(`${items.length} réalisation(s), ${todo.length} à migrer${APPLY ? '' : ' (dry-run)'}`);
  const counts = { vague: 0, correct: 0, precis: 0, titre_seul: 0, erreur: 0 };

  for (const p of todo) {
    try {
      const title = titleOf(p);
      const evaluate = FORCE || !p.clarity;
      const { clarity, manque } = evaluate
        ? await evaluateClarity({ title, contrainte: p.mainObstacle || p.contrainte || '' })
        : { clarity: p.clarity, manque: [] };
      counts[evaluate ? clarity : 'titre_seul']++;
      console.log(`${p.userId} / ${p.profilId} : « ${title} » ${clarity}${manque.length ? ` (manque : ${manque.join(', ')})` : ''}`);
      if (APPLY) {
        const now = new Date().toISOString();
        await ddb.send(new UpdateCommand({
          TableName: TABLE_PROFILS, Key: { userId: p.userId, profilId: p.profilId },
          ConditionExpression: 'attribute_exists(userId)',
          UpdateExpression: 'SET title = if_not_exists(title, :t), clarity = :c, clarityEvaluatedAt = :ev, clarityBefore = if_not_exists(clarityBefore, :c)',
          ExpressionAttributeValues: { ':t': title, ':c': clarity, ':ev': evaluate ? now : (p.clarityEvaluatedAt || now) },
        }));
        if (evaluate) console.log(JSON.stringify({ type: 'analytics', event: 'clarity_before', userId: p.userId, ts: now, origin: 'migration', clarity }));
      }
    } catch (e) {
      counts.erreur++;
      console.error(`${p.userId} / ${p.profilId} : ERREUR ${e.name}: ${e.message}`);
    }
  }
  console.log(JSON.stringify(counts));
}

main().catch(e => { console.error(e); process.exit(1); });
