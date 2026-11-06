// Détection des fautes de frappe courantes dans une adresse email, avant
// l'envoi du magic link (un domaine mal tapé = email jamais reçu, sans erreur
// côté SES). Renvoie l'adresse corrigée proposée, ou null si rien de suspect.

// Extensions mal tapées → extension probable. On n'inclut pas « .co »
// (extension valide) ni rien d'ambigu.
const TLD_FIXES: Record<string, string> = {
  con: 'com', cmo: 'com', ocm: 'com', cpm: 'com', vom: 'com', xom: 'com',
  comm: 'com', coom: 'com', cm: 'com', om: 'com',
  frr: 'fr', fe: 'fr', ft: 'fr',
  caa: 'ca', cq: 'ca',
  nett: 'net', ner: 'net',
  orgg: 'org', ogr: 'org',
};

const KNOWN_DOMAINS = [
  'gmail.com', 'googlemail.com',
  'hotmail.com', 'hotmail.fr', 'hotmail.ca',
  'outlook.com', 'outlook.fr', 'live.com', 'live.fr', 'live.ca', 'msn.com',
  'yahoo.com', 'yahoo.fr', 'yahoo.ca',
  'icloud.com', 'me.com', 'mac.com',
  'protonmail.com', 'proton.me',
  'orange.fr', 'wanadoo.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'bbox.fr',
  'videotron.ca', 'sympatico.ca', 'bell.net', 'rogers.com',
];

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = tmp;
    }
  }
  return prev[b.length];
}

function closestKnownDomain(domain: string): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const known of KNOWN_DOMAINS) {
    // Domaines très courts (me.com, sfr.fr…) : trop de vrais domaines à une
    // lettre près, on ne propose pas de correction approximative.
    if (known.length < 8) continue;
    const d = levenshtein(domain, known);
    // Tolérance plus stricte sur les domaines courts pour éviter les faux positifs.
    const max = known.length >= 9 ? 2 : 1;
    if (d > 0 && d <= max && d < bestDist) {
      best = known;
      bestDist = d;
    }
  }
  return best;
}

export function suggestEmailFix(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;

  const local  = email.slice(0, at);
  let domain   = email.slice(at + 1).replace(/\.+$/, '');
  if (KNOWN_DOMAINS.includes(domain)) return null;

  // 1. Extension mal tapée (ex. akambi-fagbohoun.con → .com)
  const dot = domain.lastIndexOf('.');
  if (dot > 0) {
    const tld = domain.slice(dot + 1);
    const fixedTld = TLD_FIXES[tld];
    if (fixedTld) domain = `${domain.slice(0, dot)}.${fixedTld}`;
  }

  // 2. Fournisseur courant mal tapé (ex. gmial.com → gmail.com)
  if (!KNOWN_DOMAINS.includes(domain)) {
    const close = closestKnownDomain(domain);
    if (close) domain = close;
  }

  const fixed = `${local}@${domain}`;
  return fixed !== email ? fixed : null;
}
