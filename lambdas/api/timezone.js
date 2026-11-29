'use strict';

/**
 * Fuseau horaire d'un utilisateur (champ `timezone` IANA de discipline_users)
 * et sa provenance (`timezoneSource` : 'auto' = fuseau de l'appareil,
 * 'manual' = choisi dans les réglages).
 *
 * Les rappels (matin, midi, rituel, annonce du soir) ne sont pas planifiés à
 * l'avance : chaque Lambda push (EventBridge rate(15 minutes)) relit
 * `user.timezone` à chaque passage et compare l'heure locale à l'heure choisie.
 * Changer le fuseau suffit donc à « recalculer » les rappels : il n'y a
 * aucune planification à refaire. Si un jour un rappel est figé dans une
 * planification (EventBridge Scheduler…), c'est ici qu'il faudra la refaire,
 * pour le script d'admin comme pour l'API.
 *
 * Module partagé : copié à l'identique dans lambdas/auth/ (création de compte)
 * et utilisé par scripts/set-timezone.js.
 */

const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const FALLBACK_TIMEZONE = 'America/Toronto';
const SOURCES = new Set(['auto', 'manual']);

/** Fuseau IANA reconnu par le moteur Intl (Europe/Paris, America/Toronto…). */
function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.includes('/') || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Nom canonique (casse corrigée : europe/paris → Europe/Paris). */
function canonicalTimezone(tz) {
  if (!isValidTimezone(tz)) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).resolvedOptions().timeZone;
}

/**
 * Le fuseau de l'appareil doit-il remplacer celui du compte ?
 * Non si l'utilisateur l'a choisi à la main, ni s'il est déjà identique.
 */
function shouldApplyDeviceTimezone(user, deviceTz) {
  const tz = canonicalTimezone(deviceTz);
  if (!tz || !user) return false;
  if (user.timezoneSource === 'manual') return false;
  return user.timezone !== tz || user.timezoneSource !== 'auto';
}

/**
 * Écrit le fuseau et sa provenance, sans toucher aucun autre champ.
 * `onlyIfNotManual` : la mise à jour automatique ne doit jamais écraser un
 * choix manuel fait entre-temps depuis un autre appareil.
 * Retourne { changed, previous } ; previous = ancien fuseau.
 */
async function applyTimezone(ddb, table, userId, tz, source, { onlyIfNotManual = false } = {}) {
  const timezone = canonicalTimezone(tz);
  if (!timezone) throw new Error(`Fuseau invalide : ${tz}`);
  if (!SOURCES.has(source)) throw new Error(`Source invalide : ${source}`);

  const condition = onlyIfNotManual
    ? 'attribute_exists(userId) AND (attribute_not_exists(timezoneSource) OR timezoneSource <> :manual)'
    : 'attribute_exists(userId)';
  try {
    const res = await ddb.send(new UpdateCommand({
      TableName: table,
      Key: { userId },
      UpdateExpression: 'SET #tz = :tz, timezoneSource = :src',
      ConditionExpression: condition,
      ExpressionAttributeNames: { '#tz': 'timezone' },
      ExpressionAttributeValues: {
        ':tz': timezone, ':src': source,
        ...(onlyIfNotManual ? { ':manual': 'manual' } : {}),
      },
      ReturnValues: 'UPDATED_OLD',
    }));
    await rescheduleReminders(userId, timezone);
    return { changed: true, previous: res.Attributes?.timezone ?? null, timezone };
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') return { changed: false, previous: null, timezone };
    throw e;
  }
}

/**
 * Rappels planifiés à refaire après un changement de fuseau. Aucun pour
 * l'instant (voir l'en-tête) : les Lambdas push relisent le fuseau.
 */
async function rescheduleReminders(/* userId, timezone */) {
  return { rescheduled: 0 };
}

module.exports = {
  FALLBACK_TIMEZONE, isValidTimezone, canonicalTimezone,
  shouldApplyDeviceTimezone, applyTimezone, rescheduleReminders,
};
