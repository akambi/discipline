// Libellés affichés pour les catégories de tâches (valeurs techniques renvoyées par la capture).
export const CATEGORY_LABELS: Record<string, string> = {
  admin:     '📋 Admin',
  revenu:    '💰 Revenu',
  projet:    '🚀 Projet',
  personnel: '👤 Personnel',
};

export function categoryLabel(category: string | null | undefined): string {
  if (!category) return '';
  return CATEGORY_LABELS[category] ?? category;
}

// `date` is a "YYYY-MM-DD" string with no time component. Parsing it with
// `new Date(date)` treats it as UTC midnight, which JS then renders in the
// device's local timezone — a day early in any negative-offset timezone
// (e.g. Montreal). Building the Date from its parts uses the local
// constructor instead, so the calendar day never shifts.
export function formatLocalDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('fr-CA', { weekday: 'long', month: 'long', day: 'numeric' });
}

/** Échéance d'une réalisation (« 30 juin 2028 »), même règle de fuseau que formatLocalDate. */
export function formatDeadline(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Date(year, month - 1, day).toLocaleDateString('fr-CA', { year: 'numeric', month: 'long', day: 'numeric' });
}

export const JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
