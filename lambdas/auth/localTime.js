'use strict';

// Dates « fin de journée locale » pour les accès offerts à durée limitée.
// Module pur, aussi utilisé par scripts/access-codes.js et
// dynamo/set-complimentary.js (require relatif, non déployé avec eux).

const DEFAULT_TIMEZONE = 'America/Montreal';

function safeTz(tz) {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return DEFAULT_TIMEZONE; }
}

// Décalage (ms) du fuseau à l'instant ts : heure locale lue comme UTC − ts.
function tzOffsetMs(ts, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ts)).map(p => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Date locale AAAA-MM-JJ de l'instant ts dans le fuseau tz. */
function localDate(ts, tz = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: safeTz(tz), year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ts));
}

/** Ajoute n jours à une date AAAA-MM-JJ (calendrier, sans fuseau). */
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Instant UTC (ISO) de 23:59:59 locale le jour dateStr (AAAA-MM-JJ) dans tz. */
function endOfLocalDay(dateStr, tz = DEFAULT_TIMEZONE) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new Error(`Date invalide : ${dateStr} (attendu AAAA-MM-JJ)`);
  const zone = safeTz(tz);
  const [y, m, d] = dateStr.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d, 23, 59, 59);
  if (new Date(naive).toISOString().slice(0, 10) !== dateStr) throw new Error(`Date invalide : ${dateStr}`);
  let ts = naive - tzOffsetMs(naive, zone);
  ts = naive - tzOffsetMs(ts, zone); // second passage : changement d'heure le jour même
  return new Date(ts).toISOString();
}

/** Fin d'accès : 23:59:59 locale du jour (aujourd'hui + days). */
function accessEndFromNow(days, tz = DEFAULT_TIMEZONE, now = Date.now()) {
  return endOfLocalDay(addDays(localDate(now, tz), days), tz);
}

/** « JJ/MM » (ou « JJ/MM/AAAA » avec withYear) dans le fuseau tz. */
function formatDayMonth(iso, tz = DEFAULT_TIMEZONE, withYear = false) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz(tz), year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return withYear ? `${p.day}/${p.month}/${p.year}` : `${p.day}/${p.month}`;
}

module.exports = { DEFAULT_TIMEZONE, localDate, addDays, endOfLocalDay, accessEndFromNow, formatDayMonth };
