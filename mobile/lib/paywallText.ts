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

/** Langue des textes (1.6.0) ; module pur, sans i18next : français par défaut. */
export type PaywallLanguage = 'fr' | 'en';

const UNITS: Record<PaywallLanguage, Record<string, [string, string]>> = {
  fr: {
    DAY:   ['jour', 'jours'],
    WEEK:  ['semaine', 'semaines'],
    MONTH: ['mois', 'mois'],
    YEAR:  ['an', 'ans'],
  },
  en: {
    DAY:   ['day', 'days'],
    WEEK:  ['week', 'weeks'],
    MONTH: ['month', 'months'],
    YEAR:  ['year', 'years'],
  },
};

export function periodLabel(kind: PlanKind, lang: PaywallLanguage = 'fr'): string {
  if (lang === 'en') return kind === 'annual' ? 'year' : 'month';
  return kind === 'annual' ? 'an' : 'mois';
}

export function formatTrial(t: TrialInfo, lang: PaywallLanguage = 'fr'): string {
  const table = UNITS[lang] ?? UNITS.fr;
  const [one, many] = table[t.unit] ?? table.DAY;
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
export function termsLine(kind: PlanKind, product: ProductLike, trial: TrialInfo | null, lang: PaywallLanguage = 'fr'): string {
  if (lang === 'en') {
    const price = `${product.priceString} per ${periodLabel(kind, 'en')}`;
    const tail  = 'Renews automatically, cancel anytime.';
    return trial
      ? `${formatTrial(trial, 'en')} free, then ${price}. ${tail}`
      : `${price}. ${tail}`;
  }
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

export function ctaLabel(trial: TrialInfo | null, lang: PaywallLanguage = 'fr'): string {
  if (lang === 'en') return trial ? 'Start free trial' : 'Subscribe';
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

export function formatDateFr(iso: string | null, lang: PaywallLanguage = 'fr'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(lang === 'en' ? 'en-CA' : 'fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** « JJ/MM » (fr) ou « Jan 11 » (en), dans le fuseau de l'appareil. */
export function formatDayMonth(iso: string | null, lang: PaywallLanguage = 'fr'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (lang === 'en') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
const STATUS = {
  fr: {
    billing:       { title: 'Problème de paiement', detail: 'Mets à jour ton moyen de paiement dans les réglages de ton store.' },
    trial:         'Essai gratuit en cours',
    trialDetail:   (d: string) => `Se termine le ${d}, puis renouvellement automatique.`,
    trialOff:      'Essai gratuit annulé',
    accessUntil:   (d: string) => `Accès jusqu'au ${d}.`,
    active:        'Actif',
    renews:        (d: string) => `Renouvellement le ${d}.`,
    cancelled:     'Annulé',
    offeredBy:     (l: string) => `Accès offert par ${l}`,
    offered:       'Accès offert',
    until:         (d: string) => `Jusqu'au ${d}.`,
    offeredBeta:   'Accès offert (bêta)',
    expired:       'Expiré',
    since:         (d: string) => `Depuis le ${d}.`,
    offeredEnded:  'Accès offert terminé',
    none:          'Aucun abonnement',
  },
  en: {
    billing:       { title: 'Payment issue', detail: 'Update your payment method in your store settings.' },
    trial:         'Free trial active',
    trialDetail:   (d: string) => `Ends on ${d}, then renews automatically.`,
    trialOff:      'Free trial cancelled',
    accessUntil:   (d: string) => `Access until ${d}.`,
    active:        'Active',
    renews:        (d: string) => `Renews on ${d}.`,
    cancelled:     'Cancelled',
    offeredBy:     (l: string) => `Free access from ${l}`,
    offered:       'Free access',
    until:         (d: string) => `Until ${d}.`,
    offeredBeta:   'Free access (beta)',
    expired:       'Expired',
    since:         (d: string) => `Since ${d}.`,
    offeredEnded:  'Free access ended',
    none:          'No subscription',
  },
};

export function subscriptionStatusLabel(
  entitlement: EntitlementLike | null,
  server: ComplimentaryLike | boolean | null,
  lang: PaywallLanguage = 'fr',
): { title: string; detail: string | null } {
  const L = STATUS[lang] ?? STATUS.fr;
  const comp: ComplimentaryLike = typeof server === 'boolean' || !server
    ? { complimentary: server === true, complimentaryPermanent: server === true }
    : server;
  if (entitlement?.isActive) {
    const date = formatDateFr(entitlement.expirationDate, lang);
    if (entitlement.billingIssueDetectedAt) return { ...L.billing };
    if (entitlement.periodType === 'TRIAL') {
      return entitlement.willRenew
        ? { title: L.trial, detail: L.trialDetail(date) }
        : { title: L.trialOff, detail: L.accessUntil(date) };
    }
    return entitlement.willRenew
      ? { title: L.active, detail: L.renews(date) }
      : { title: L.cancelled, detail: L.accessUntil(date) };
  }
  if (comp.complimentary) {
    if (!comp.complimentaryPermanent && comp.complimentaryUntil) {
      return {
        title:  comp.complimentaryLabel ? L.offeredBy(comp.complimentaryLabel) : L.offered,
        detail: L.until(formatDayMonth(comp.complimentaryUntil, lang)),
      };
    }
    return { title: L.offeredBeta, detail: null };
  }
  if (entitlement?.expirationDate) return { title: L.expired, detail: L.since(formatDateFr(entitlement.expirationDate, lang)) };
  if (comp.complimentaryExpiredAt) {
    return { title: L.offeredEnded, detail: L.since(formatDayMonth(comp.complimentaryExpiredAt, lang)) };
  }
  return { title: L.none, detail: null };
}
