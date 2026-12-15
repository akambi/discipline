// Libellés et dates affichés, dans la langue de l'app (1.6.0 : i18n).
import i18n from '../i18n';
import { formatLocalDate, formatDeadline, weekdayName } from '../i18n/format';

export { formatLocalDate, formatDeadline };

const CATEGORIES = ['admin', 'revenu', 'projet', 'personnel'] as const;
type Category = typeof CATEGORIES[number];

/** Catégorie de tâche (valeur technique renvoyée par la capture) : « 💰 Revenu » / « 💰 Income ». */
export function categoryLabel(category: string | null | undefined): string {
  if (!category) return '';
  return (CATEGORIES as readonly string[]).includes(category)
    ? i18n.t(`categories.${category as Category}`)
    : category;
}

/** Jours de la semaine, dimanche en premier (jour de revue). */
export function jours(): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map(weekdayName);
}
