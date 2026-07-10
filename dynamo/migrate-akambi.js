'use strict';

/**
 * Migration: assign a fixed UUID to legacy user "akambi".
 * Copies records in discipline_profils, discipline_tasks, discipline_signaux_soir
 * with the new UUID, creates a discipline_users entry, then optionally deletes old records.
 *
 * Usage:
 *   node dynamo/migrate-akambi.js [--dry-run] [--delete-old]
 *
 * Always run with --dry-run first.
 */

const { DynamoDBClient, ScanCommand: RawScan }         = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const LEGACY_USER_ID = 'akambi';
const NEW_USER_ID    = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'; // fixed UUID for akambi
const REGION         = process.env.DYNAMODB_REGION || 'ca-central-1';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const args   = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const deleteOld = args.includes('--delete-old');

function log(msg) { console.log(msg); }

async function migrateTable(tableName, pkField, skField) {
  log(`\n=== ${tableName} ===`);

  const res = await ddb.send(new ScanCommand({
    TableName: tableName,
    FilterExpression: `${pkField} = :uid`,
    ExpressionAttributeValues: { ':uid': LEGACY_USER_ID },
  }));

  const items = res.Items || [];
  log(`Found ${items.length} item(s) with userId="${LEGACY_USER_ID}"`);

  for (const item of items) {
    const newItem = { ...item, [pkField]: NEW_USER_ID };
    if (dryRun) {
      log(`[DRY-RUN] Would copy ${pkField}=${LEGACY_USER_ID} ${skField}=${item[skField]}`);
      continue;
    }
    await ddb.send(new PutCommand({ TableName: tableName, Item: newItem }));
    log(`Copied ${skField}=${item[skField]}`);

    if (deleteOld) {
      const key = { [pkField]: LEGACY_USER_ID, [skField]: item[skField] };
      await ddb.send(new DeleteCommand({ TableName: tableName, Key: key }));
      log(`Deleted old ${skField}=${item[skField]}`);
    }
  }
}

async function createUserEntry() {
  const userItem = {
    userId:       NEW_USER_ID,
    email:        'contact@akambi-fagbohoun.com',
    prenom:       'Akambi',
    timezone:     'America/Montreal',
    expoPushToken: null,
    dateCreation: '2024-01-01T00:00:00.000Z',
    profilsActifs: ['achat_maison'],
    actif:        true,
  };

  if (dryRun) {
    log('\n[DRY-RUN] Would create discipline_users entry:');
    log(JSON.stringify(userItem, null, 2));
    return;
  }

  await ddb.send(new PutCommand({ TableName: 'discipline_users', Item: userItem }));
  log('\nCreated discipline_users entry for akambi');
}

async function main() {
  log(`Mode: ${dryRun ? 'DRY-RUN' : 'LIVE'}${deleteOld ? ' + delete old' : ''}`);
  log(`Migrating userId "${LEGACY_USER_ID}" → "${NEW_USER_ID}"`);

  await migrateTable('discipline_profils',    'userId', 'profilId');
  await migrateTable('discipline_tasks',      'userId', 'taskId');
  await migrateTable('discipline_signaux_soir', 'userId', 'date');
  await createUserEntry();

  log('\nMigration complete.');
}

main().catch(e => { console.error(e); process.exit(1); });
