// Dates et heures dans la langue de l'app (fr-CA / en-CA).
import i18n, { currentLanguage, locale } from './index';

// "YYYY-MM-DD" sans heure : construit en heure locale (new Date("YYYY-MM-DD")
// serait minuit UTC, donc la veille dans un fuseau négatif comme Montréal).
function fromYMD(date: string): Date | null {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

/** « mardi 15 décembre » / « Tuesday, December 15 ». */
export function formatLocalDate(date: string): string {
  const d = fromYMD(date);
  if (!d) return date;
  return d.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
}

/** Échéance d'une réalisation : « 30 juin 2028 » / « June 30, 2028 ». */
export function formatDeadline(date: string): string {
  const d = fromYMD(date);
  if (!d) return date;
  return d.toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' });
}

/** Date courte d'une tâche : « 15 déc. » / « Dec 15 ». */
export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
}

/** Date longue d'un instant : « 15 décembre 2026 » / « December 15, 2026 ». */
export function formatLongDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Jour et mois : « 11/01 » (fr) / « Jan 11 » (en), dans le fuseau de l'appareil. */
export function formatDayMonth(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (currentLanguage() === 'en') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Heure « HH:mm » affichée : « 08:00 » (fr) / « 8:00 AM » (en). */
export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  if (currentLanguage() !== 'en') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Nom du jour (0 = dimanche), avec majuscule : « Dimanche » / « Sunday ». */
export function weekdayName(day: number): string {
  return i18n.t(`common.weekdays.${day}` as 'common.weekdays.0');
}

/** Distance relative sans date exacte : « il y a 3 jours » / « 3 days ago ». */
export function formatRelative(dateIso: string): string {
  const diffDays = Math.floor((Date.now() - new Date(dateIso).getTime()) / 86400e3);
  if (diffDays <= 0) return i18n.t('circle.today');
  if (diffDays < 30) return i18n.t('circle.daysAgo', { count: diffDays });
  return i18n.t('circle.monthsAgo', { count: Math.floor(diffDays / 30) });
}
