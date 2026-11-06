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
