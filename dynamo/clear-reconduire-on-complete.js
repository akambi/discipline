'use strict';

/**
 * One-off cleanup: clear the `reconduire` flag on tasks that are already
 * `statut: 'complete'`. Needed because, before the fix to
 * lambdas/pilotage-soir/index.js getActiveTasks and the completion
 * handlers (lambdas/api/index.js handlePatchTask, lambdas/alexa/intents/
 * BilanSoirIntent.js), completing a task never cleared `reconduire` — so a
 * completed task that had been postponed once stayed forced as a
 * top-priority "critique" signal indefinitely.
 *
 * Usage:
 *   node dynamo/clear-reconduire-on-complete.js --dry-run
 *   node dynamo/clear-reconduire-on-complete.js
 *
 * Always run with --dry-run first.
 */

const { DynamoDBClient }                                   = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const REGION = process.env.DYNAMODB_REGION || 'us-east-1';
const TABLE  = process.env.TABLE_TASKS || 'discipline_tasks';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const args   = process.argv.slice(2);
const dryRun = args.includes('--dry-run');

function log(msg) { console.log(msg); }

async function main() {
  log(`Mode: ${dryRun ? 'DRY-RUN' : 'LIVE'}`);
  log(`Scanning ${TABLE} for statut="complete" AND reconduire=true...`);

  let items = [];
  let lastKey;
  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE,
      FilterExpression: '#s = :complete AND reconduire = :true',
      ExpressionAttributeNames: { '#s': 'statut' },
      ExpressionAttributeValues: { ':complete': 'complete', ':true': true },
      ExclusiveStartKey: lastKey,
    }));
    items = items.concat(res.Items || []);
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  log(`Found ${items.length} task(s) to clean up.\n`);

  let updated = 0;
  for (const item of items) {
    const label = `${item.taskId} — "${item.content}" (userId=${item.userId})`;
    if (dryRun) {
      log(`[DRY-RUN] Would clear reconduire on ${label}`);
      continue;
    }
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { userId: item.userId, taskId: item.taskId },
      UpdateExpression: 'SET reconduire = :false',
      ConditionExpression: '#s = :complete', // re-check at write time, in case it reopened mid-scan
      ExpressionAttributeNames: { '#s': 'statut' },
      ExpressionAttributeValues: { ':false': false, ':complete': 'complete' },
    }));
    log(`Cleared reconduire on ${label}`);
    updated++;
  }

  log(`\nTerminé — ${updated} tâche(s) nettoyée(s) sur ${items.length} trouvée(s).`);
}

main().catch(e => { console.error(e); process.exit(1); });
