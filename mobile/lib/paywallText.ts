// Textes du paywall calculés à partir des données du store (règle Apple 3.1.2) :
// aucun prix ni durée codés en dur. Module pur (aucun import natif) pour être
// testé hors appareil — voir tests/paywall-text.test.js.

export type PlanKind = 'annual' | 'monthly';

export interface TrialInfo {
  /** ex. 7 */
  value: number;
  /** DAY | WEEK | MONTH | YEAR */
  unit: string;
}

// Forme minimale des produits RevenueCat utilisée ici (PurchasesStoreProduct).
export interface ProductLike {
  price: number;
  priceString: string;
  introPrice?: { price: number; periodUnit: string; periodNumberOfUnits: number } | null;
  defaultOption?: { freePhase?: { billingPeriod?: { unit: string; value: number } | null } | null } | null;
}

const UNIT_FR: Record<string, [string, string]> = {
  DAY:   ['jour', 'jours'],
  WEEK:  ['semaine', 'semaines'],
  MONTH: ['mois', 'mois'],
  YEAR:  ['an', 'ans'],
};

export function periodLabel(kind: PlanKind): string {
  return kind === 'annual' ? 'an' : 'mois';
}

export function formatTrial(t: TrialInfo): string {
  const [one, many] = UNIT_FR[t.unit] ?? ['jour', 'jours'];
  return `${t.value} ${t.value > 1 ? many : one}`;
}

/**
 * Essai gratuit proposé par le store pour ce produit, ou null.
 * iOS : introPrice à 0 (l'éligibilité est vérifiée à part, voir `eligible`).
 * Android : freePhase de l'option par défaut (Play n'expose l'offre qu'aux éligibles).
 */
export function trialOf(product: ProductLike, eligible: boolean | null = null): TrialInfo | null {
  if (eligible === false) return null;
  const free = product.defaultOption?.freePhase?.billingPeriod;
  if (free && free.value > 0) return { value: free.value, unit: free.unit };
  const intro = product.introPrice;
  if (intro && intro.price === 0 && intro.periodNumberOfUnits > 0) {
    return { value: intro.periodNumberOfUnits, unit: intro.periodUnit };
  }
  return null;
}

/** Mention obligatoire sous chaque forfait / bouton. */
export function termsLine(kind: PlanKind, product: ProductLike, trial: TrialInfo | null): string {
  const price = `${product.priceString} par ${periodLabel(kind)}`;
  const tail  = 'Renouvellement automatique, annulable à tout moment.';
  return trial
    ? `${formatTrial(trial)} gratuits, puis ${price}. ${tail}`
    : `${price}. ${tail}`;
}

/** Économie de l'annuel par rapport à 12 mensualités, en % entier (arrondi inférieur), ou null. */
export function annualSavingsPercent(annual: ProductLike | null, monthly: ProductLike | null): number | null {
  if (!annual || !monthly) return null;
  if (!(annual.price > 0) || !(monthly.price > 0)) return null;
  const pct = Math.floor((1 - annual.price / (12 * monthly.price)) * 100);
  return pct > 0 ? pct : null;
}

export function ctaLabel(trial: TrialInfo | null): string {
  return trial ? "Commencer l'essai gratuit" : "S'abonner";
}

// ─── Statut d'abonnement affiché dans Réglages ──────────────────────────────

export interface EntitlementLike {
  isActive: boolean;
  willRenew: boolean;
  periodType: string;
  expirationDate: string | null;
  billingIssueDetectedAt?: string | null;
}

export function formatDateFr(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** « JJ/MM » dans le fuseau de l'appareil. */
export function formatDayMonth(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Accès offert tel que renvoyé par le serveur (sous-ensemble de ServerPremium). */
export interface ComplimentaryLike {
  complimentary: boolean;
  complimentaryPermanent?: boolean;
  complimentaryUntil?: string | null;
  complimentaryLabel?: string | null;
  complimentaryExpiredAt?: string | null;
}

/**
 * Libellé du statut. `entitlement` = entitlement « premium » du SDK (actif
 * ou dernier connu), `server` = accès offert renvoyé par le serveur (un booléen
 * reste accepté : accès offert sans détail).
 */
export function subscriptionStatusLabel(
  entitlement: EntitlementLike | null,
  server: ComplimentaryLike | boolean | null,
): { title: string; detail: string | null } {
  const comp: ComplimentaryLike = typeof server === 'boolean' || !server
    ? { complimentary: server === true, complimentaryPermanent: server === true }
    : server;
  if (entitlement?.isActive) {
    const date = formatDateFr(entitlement.expirationDate);
    if (entitlement.billingIssueDetectedAt) {
      return { title: 'Problème de paiement', detail: 'Mets à jour ton moyen de paiement dans les réglages de ton store.' };
    }
    if (entitlement.periodType === 'TRIAL') {
      return entitlement.willRenew
        ? { title: 'Essai gratuit en cours', detail: `Se termine le ${date}, puis renouvellement automatique.` }
        : { title: 'Essai gratuit annulé', detail: `Accès jusqu'au ${date}.` };
    }
    return entitlement.willRenew
      ? { title: 'Actif', detail: `Renouvellement le ${date}.` }
      : { title: 'Annulé', detail: `Accès jusqu'au ${date}.` };
  }
  if (comp.complimentary) {
    if (!comp.complimentaryPermanent && comp.complimentaryUntil) {
      return {
        title:  comp.complimentaryLabel ? `Accès offert par ${comp.complimentaryLabel}` : 'Accès offert',
        detail: `Jusqu'au ${formatDayMonth(comp.complimentaryUntil)}.`,
      };
    }
    return { title: 'Accès offert (bêta)', detail: null };
  }
  if (entitlement?.expirationDate) return { title: 'Expiré', detail: `Depuis le ${formatDateFr(entitlement.expirationDate)}.` };
  if (comp.complimentaryExpiredAt) {
    return { title: 'Accès offert terminé', detail: `Depuis le ${formatDayMonth(comp.complimentaryExpiredAt)}.` };
  }
  return { title: 'Aucun abonnement', detail: null };
}
