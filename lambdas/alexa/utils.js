function getLocalDate(timezoneOffset = -4) {
  const local = new Date(Date.now() + timezoneOffset * 3600 * 1000);
  return local.toISOString().slice(0, 10);
}

function getHeureLocale(timezoneOffset = -4) {
  if (process.env.FORCE_HEURE) return parseInt(process.env.FORCE_HEURE, 10);
  const local = new Date(Date.now() + timezoneOffset * 3600 * 1000);
  return local.getUTCHours();
}

// Utilisateur mono-tenant pour le skill Discipline.
// Le userId "akambi" était utilisé avant la migration multi-tenant ; les tables
// discipline_* utilisent maintenant l'UUID généré par discipline_users lors de la
// création du compte (contact@akambi-fagbohoun.com). "akambi" n'a plus aucune donnée
// depuis la migration — d'où la synchronisation cassée.
const DISCIPLINE_USER_ID = process.env.DISCIPLINE_USER_ID || 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

module.exports = { getLocalDate, getHeureLocale, DISCIPLINE_USER_ID };
