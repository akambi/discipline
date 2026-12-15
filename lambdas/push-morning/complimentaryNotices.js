'use strict';

// Fin des accès offerts à durée limitée (codes partenaires, `complimentaryUntil`) :
// - notification 3 jours avant puis le jour même, à l'heure du matin de
//   l'utilisateur, qui ouvre le paywall (data.screen = 'paywall') ;
// - événement `complimentary_expired` une fois la date passée.
// Dédoublonnage : chaque marqueur stocke la valeur de complimentaryUntil à
// laquelle il correspond. Une prolongation (nouvelle date) relance donc les
// notifications sans remise à zéro explicite.

const { storeActive } = require('./premium');
const { t, userLanguage, formatShortDate } = require('./i18n');

const DEFAULT_TIMEZONE = 'America/Montreal';
const NOTICE_DAYS      = { j3: 3, j0: 0 };

function localDate(ts, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

function dayDiff(fromDate, toDate) {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400e3);
}

function untilOf(user) {
  if (!user || user.complimentary === true) return null;
  const ms = Date.parse(user.complimentaryUntil || '');
  return Number.isFinite(ms) ? ms : null;
}

/** Notification à envoyer aujourd'hui : { kind: 'j3'|'j0', daysLeft } ou null. */
function noticeFor(user, now = Date.now()) {
  const until = untilOf(user);
  if (until === null || until <= now) return null;
  if (storeActive(user, now)) return null; // déjà abonné : rien à proposer
  const tz       = user.timezone || DEFAULT_TIMEZONE;
  const daysLeft = dayDiff(localDate(now, tz), localDate(until, tz));
  for (const [kind, days] of Object.entries(NOTICE_DAYS)) {
    const marker = kind === 'j3' ? user.complimentaryNoticeJ3 : user.complimentaryNoticeJ0;
    if (daysLeft === days && marker !== user.complimentaryUntil) return { kind, daysLeft };
  }
  return null;
}

/** La date de fin est passée et l'événement n'a pas encore été journalisé. */
function expiredToLog(user, now = Date.now()) {
  const until = untilOf(user);
  return until !== null && until <= now && user.complimentaryExpiredLogged !== user.complimentaryUntil;
}

function formatDayMonth(iso, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || DEFAULT_TIMEZONE, month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}`;
}

// L'essai n'est mentionné que si l'utilisateur n'a jamais eu d'abonnement
// (éligibilité probable) ; la durée est configurable (TRIAL_DAYS_LABEL).
function noticeMessage(user, notice, env = process.env) {
  const lang = userLanguage(user);
  const trialDays = String(env.TRIAL_DAYS_LABEL ?? '7').trim();
  const offer = !user.abonnement && trialDays
    ? t(lang, 'notice.offerTrial', { days: trialDays })
    : t(lang, 'notice.offer');
  const when = notice.kind === 'j0'
    ? t(lang, 'notice.endsToday')
    : t(lang, 'notice.endsOn', {
      date: lang === 'en' ? formatShortDate('en', user.complimentaryUntil, user.timezone || DEFAULT_TIMEZONE) : formatDayMonth(user.complimentaryUntil, user.timezone),
    });
  return {
    title: t(lang, 'notice.title'),
    body:  `${when} ${offer}`,
    data:  { screen: 'paywall', source: 'expiration' },
  };
}

module.exports = { noticeFor, expiredToLog, noticeMessage, localDate, dayDiff };
