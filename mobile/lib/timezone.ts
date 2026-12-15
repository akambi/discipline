// Fuseau horaire de l'appareil et liste des fuseaux proposés dans les Réglages.
// Module sans dépendance React Native (testé dans tests/timezone-mobile.test.js).

export type TimezoneSource = 'auto' | 'manual';

/** Fuseau IANA de l'appareil (Europe/Paris…), ou null s'il est inconnu. */
export function getDeviceTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.includes('/') ? tz : null;
  } catch {
    return null;
  }
}

/** label : nom affiché en français ; labelEn : en anglais, s'il diffère (1.6.0). */
export interface TimezoneOption { tz: string; label: string; labelEn?: string }

export type TimezoneLanguage = 'fr' | 'en';

function localized(o: TimezoneOption, lang: TimezoneLanguage): TimezoneOption {
  return lang === 'en' && o.labelEn ? { ...o, label: o.labelEn } : o;
}

/** Fuseaux courants, en tête de liste. */
export const COMMON_TIMEZONES: TimezoneOption[] = [
  { tz: 'America/Toronto',     label: 'Montréal / Toronto', labelEn: "Montreal / Toronto" },
  { tz: 'Europe/Paris',        label: 'Paris' },
  { tz: 'Europe/Brussels',     label: 'Bruxelles', labelEn: "Brussels" },
  { tz: 'Europe/Zurich',       label: 'Genève', labelEn: "Geneva" },
  { tz: 'Africa/Dakar',        label: 'Dakar' },
  { tz: 'Africa/Abidjan',      label: 'Abidjan' },
  { tz: 'Africa/Casablanca',   label: 'Casablanca' },
];

/** Autres fuseaux accessibles par la recherche. */
const OTHER_TIMEZONES: TimezoneOption[] = [
  { tz: 'America/Montreal',    label: 'Montréal', labelEn: "Montreal" },
  { tz: 'America/Halifax',     label: 'Halifax / Moncton' },
  { tz: 'America/St_Johns',    label: 'Saint-Jean de Terre-Neuve', labelEn: "St. John's" },
  { tz: 'America/Winnipeg',    label: 'Winnipeg' },
  { tz: 'America/Regina',      label: 'Regina' },
  { tz: 'America/Edmonton',    label: 'Edmonton / Calgary' },
  { tz: 'America/Vancouver',   label: 'Vancouver' },
  { tz: 'America/New_York',    label: 'New York / Miami' },
  { tz: 'America/Chicago',     label: 'Chicago' },
  { tz: 'America/Denver',      label: 'Denver' },
  { tz: 'America/Los_Angeles', label: 'Los Angeles' },
  { tz: 'America/Port-au-Prince', label: 'Port-au-Prince' },
  { tz: 'America/Martinique',  label: 'Martinique' },
  { tz: 'America/Guadeloupe',  label: 'Guadeloupe' },
  { tz: 'America/Cayenne',     label: 'Cayenne' },
  { tz: 'America/Mexico_City', label: 'Mexico', labelEn: "Mexico City" },
  { tz: 'America/Sao_Paulo',   label: 'São Paulo' },
  { tz: 'Indian/Reunion',      label: 'La Réunion', labelEn: "Réunion" },
  { tz: 'Indian/Mauritius',    label: 'Maurice', labelEn: "Mauritius" },
  { tz: 'Indian/Mayotte',      label: 'Mayotte' },
  { tz: 'Indian/Antananarivo', label: 'Antananarivo' },
  { tz: 'Pacific/Noumea',      label: 'Nouméa', labelEn: "Noumea" },
  { tz: 'Pacific/Tahiti',      label: 'Tahiti' },
  { tz: 'Europe/London',       label: 'Londres', labelEn: "London" },
  { tz: 'Europe/Lisbon',       label: 'Lisbonne', labelEn: "Lisbon" },
  { tz: 'Europe/Madrid',       label: 'Madrid' },
  { tz: 'Europe/Luxembourg',   label: 'Luxembourg' },
  { tz: 'Europe/Monaco',       label: 'Monaco' },
  { tz: 'Europe/Berlin',       label: 'Berlin' },
  { tz: 'Europe/Rome',         label: 'Rome' },
  { tz: 'Europe/Amsterdam',    label: 'Amsterdam' },
  { tz: 'Europe/Athens',       label: 'Athènes', labelEn: "Athens" },
  { tz: 'Europe/Istanbul',     label: 'Istanbul' },
  { tz: 'Europe/Moscow',       label: 'Moscou', labelEn: "Moscow" },
  { tz: 'Africa/Algiers',      label: 'Alger', labelEn: "Algiers" },
  { tz: 'Africa/Tunis',        label: 'Tunis' },
  { tz: 'Africa/Cairo',        label: 'Le Caire', labelEn: "Cairo" },
  { tz: 'Africa/Bamako',       label: 'Bamako' },
  { tz: 'Africa/Ouagadougou',  label: 'Ouagadougou' },
  { tz: 'Africa/Conakry',      label: 'Conakry' },
  { tz: 'Africa/Lome',         label: 'Lomé' },
  { tz: 'Africa/Porto-Novo',   label: 'Cotonou / Porto-Novo' },
  { tz: 'Africa/Niamey',       label: 'Niamey' },
  { tz: 'Africa/Lagos',        label: 'Lagos' },
  { tz: 'Africa/Douala',       label: 'Douala / Yaoundé' },
  { tz: 'Africa/Libreville',   label: 'Libreville' },
  { tz: 'Africa/Kinshasa',     label: 'Kinshasa' },
  { tz: 'Africa/Lubumbashi',   label: 'Lubumbashi' },
  { tz: 'Africa/Brazzaville',  label: 'Brazzaville' },
  { tz: 'Africa/Kigali',       label: 'Kigali' },
  { tz: 'Africa/Nairobi',      label: 'Nairobi' },
  { tz: 'Africa/Johannesburg', label: 'Johannesburg' },
  { tz: 'Asia/Dubai',          label: 'Dubaï', labelEn: "Dubai" },
  { tz: 'Asia/Beirut',         label: 'Beyrouth', labelEn: "Beirut" },
  { tz: 'Asia/Kolkata',        label: 'Inde', labelEn: "India" },
  { tz: 'Asia/Bangkok',        label: 'Bangkok' },
  { tz: 'Asia/Ho_Chi_Minh',    label: 'Hô Chi Minh-Ville', labelEn: "Ho Chi Minh City" },
  { tz: 'Asia/Shanghai',       label: 'Chine', labelEn: "China" },
  { tz: 'Asia/Tokyo',          label: 'Tokyo' },
  { tz: 'Australia/Sydney',    label: 'Sydney' },
];

function norm(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Nom lisible d'un fuseau (« Paris »), ou le nom IANA à défaut. */
export function timezoneLabel(tz: string | null | undefined, lang: TimezoneLanguage = 'fr'): string {
  if (!tz) return '—';
  const known = [...COMMON_TIMEZONES, ...OTHER_TIMEZONES].find(o => o.tz === tz);
  return known ? localized(known, lang).label : tz.replace(/_/g, ' ');
}

/**
 * Fuseaux proposés pour une recherche : les courants si la recherche est
 * vide, sinon ceux dont le nom ou l'identifiant IANA correspond. `extra` :
 * fuseaux du moteur Intl (Intl.supportedValuesOf), quand il les fournit.
 */
export function searchTimezones(query: string, extra: string[] = [], lang: TimezoneLanguage = 'fr'): TimezoneOption[] {
  const q = norm(query.trim());
  if (!q) return lang === 'fr' ? COMMON_TIMEZONES : COMMON_TIMEZONES.map(o => localized(o, lang));
  const seen = new Set<string>();
  const out: TimezoneOption[] = [];
  const all: TimezoneOption[] = [
    ...COMMON_TIMEZONES, ...OTHER_TIMEZONES,
    ...extra.map(tz => ({ tz, label: tz.split('/').pop()!.replace(/_/g, ' ') })),
  ];
  for (const o of all) {
    if (seen.has(o.tz)) continue;
    // Recherche dans les deux langues (« Londres » comme « London »).
    if (norm(o.label).includes(q) || (o.labelEn && norm(o.labelEn).includes(q)) || norm(o.tz).includes(q)) {
      seen.add(o.tz);
      out.push(localized(o, lang));
    }
  }
  return out.slice(0, 50);
}

/** Fuseaux IANA du moteur, si disponibles (pas toujours sur Hermes). */
export function engineTimezones(): string[] {
  try {
    const fn = (Intl as any).supportedValuesOf;
    return typeof fn === 'function' ? fn('timeZone') : [];
  } catch {
    return [];
  }
}
