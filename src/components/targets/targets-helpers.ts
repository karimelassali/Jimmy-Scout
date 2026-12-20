// Pure helpers for the Targets ("Entreprises prêtes") screen — kept free of
// React/CSS imports so they can be unit-tested with plain node:test.

import type { Company, SuppressionEntry } from '@/packages/types/src/database.ts';
import type { PoolCompany } from '@/src/data/pool-sample.ts';

export type CompanyStatus = 'ready' | 'to_verify' | 'no_email' | 'refused';
export type StatusFilter = 'all' | 'ready' | 'to_verify' | 'no_email';

/** Accent-insensitive lowercase, so "Zurich" matches "Zürich". */
export function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function getCompanyStatus(company: Company): CompanyStatus {
  if (company.unsubscribed) return 'refused';
  if (!company.email) return 'no_email';
  if (company.verified_email === false) return 'to_verify';
  return 'ready';
}

/**
 * Villes vérifiées au registre des entreprises (Zefix), recherche du
 * 12 nov. 2026. Ne contient que des villes confirmées par le registre pour
 * le siège de la société — jamais de villes devinées ni copiées d'un mock.
 * - Käppeli Bau AG : siège (SA, CHE105762075) à Sargans ; les succursales
 *   sont à Walenstadt, Bad Ragaz, Coire et Mels.
 * KIBAG Kieswerk & Concassage AG et Züblin Bau AG : aucune entrée sous ce
 * nom exact au registre le 12 nov. 2026 — pas de ville vérifiée, donc pas
 * d'entrée ici ; l'affichage retombe sur le canton (voir getDisplayCity).
 */
export const VERIFIED_CITY_BY_NAME: Record<string, string> = {
  'Käppeli Bau AG': 'Sargans',
  // Walo Bertschinger AG: legal seat Dietikon (ZH), verified via walo.ch /
  // UID register, 2 Dec 2026. The seed carries no city column, so without
  // this the company renders as the generic "Canton ZH" fallback.
  'Walo Bertschinger AG': 'Dietikon',
};

/**
 * Ville affichée pour une société : la ville enregistrée, sinon la ville
 * vérifiée au registre, sinon le canton — jamais « Ville inconnue ».
 */
export function getDisplayCity(company: Company): string {
  if (company.city) return company.city;
  const verified = VERIFIED_CITY_BY_NAME[company.name];
  if (verified) return verified;
  return `Canton ${company.canton}`;
}

/**
 * Trouve l'entrée de refus qui concerne cette société (même courriel, ou
 * même domaine). La liste des refus est globale ; sans ce filtre, le
 * registre des refus mélangerait les rebonds de toutes les sociétés.
 */
export function findSuppressionForCompany(
  suppressions: SuppressionEntry[],
  company: Company
): SuppressionEntry | undefined {
  const email = (company.email || '').trim().toLowerCase();
  if (email) {
    const byEmail = suppressions.find(
      (s) => (s.email || '').trim().toLowerCase() === email && s.unsubscribed !== false
    );
    if (byEmail) return byEmail;
    const domain = email.split('@')[1];
    if (domain) {
      const byDomain = suppressions.find(
        (s) => (s.domain || '').trim().toLowerCase() === domain && s.unsubscribed !== false
      );
      if (byDomain) return byDomain;
    }
  }
  return undefined;
}

/** Libellé français d'un motif de refus, pour l'affichage sur la carte. */
export function suppressionReasonLabel(reason: string): string {
  switch (reason) {
    case 'hard_bounce':
      return 'courriel en rebond';
    case 'complaint':
      return 'plainte pour spam';
    case 'unsubscribe_reply':
      return 'désinscription par courriel';
    case 'manual_opt_out':
    case 'manual_suppression':
      return 'refus manuel';
    default:
      return reason;
  }
}

export function filterCompanies(
  companies: Company[],
  search: string,
  canton: string,
  language: string,
  status: StatusFilter
): Company[] {
  const q = normalizeSearch(search.trim());
  return companies
    .filter((c) => {
      if (canton !== 'all' && c.canton.toUpperCase() !== canton) return false;
      if (language !== 'all' && (c.language || 'de') !== language) return false;
      if (status !== 'all' && getCompanyStatus(c) !== status) return false;
      if (!q) return true;
      const haystack = normalizeSearch(
        [c.name, getDisplayCity(c), c.canton, c.email || '', c.contact_person || ''].join(' ')
      );
      return haystack.includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export function filterPool(pool: PoolCompany[], search: string): PoolCompany[] {
  const q = normalizeSearch(search.trim());
  if (!q) return pool;
  return pool.filter((p) => {
    const haystack = normalizeSearch(
      [p.name, p.city, p.canton, p.uid, p.purpose].join(' ')
    );
    return haystack.includes(q);
  });
}

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com',
  'yahoo.com', 'yahoo.fr', 'icloud.com', 'me.com', 'gmx.ch', 'gmx.net',
  'bluewin.ch', 'sunrise.ch', 'proton.me', 'protonmail.com',
]);

function companyDomain(company: Company): string | null {
  const fromValue = (value?: string | null): string | null => {
    if (!value) return null;
    const raw = value.trim().toLowerCase();
    const host = (raw.includes('@') ? raw.split('@').pop() || '' : raw)
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0]
      .split(':')[0];
    return host && host.includes('.') && !GENERIC_EMAIL_DOMAINS.has(host) ? host : null;
  };
  return fromValue(company.domain) || fromValue(company.website) || fromValue(company.email);
}

/**
 * Logo sources for a fetched company, best first: the real logo scraped
 * from its own website (stored logo_url), then its site favicon as a
 * stand-in while the backfill has not landed yet. Empty = show initials.
 */
export function getCompanyLogoSources(company: Company): string[] {
  const sources: string[] = [];
  const stored = (company.logo_url || '').trim();
  if (/^https?:\/\//i.test(stored)) sources.push(stored);
  const domain = companyDomain(company);
  if (domain) {
    const favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=256`;
    if (!sources.includes(favicon)) sources.push(favicon);
  }
  return sources;
}

/** Initials shown when a company has no usable logo image. */
export function getCompanyInitials(name: string): string {
  const stop = new Set(['für', 'de', 'et', 'von', 'der', 'die', 'das', 'le', 'la', 'les', 'du', 'des', 'di', 'e']);
  const legal = new Set(['sa', 'sàrl', 'sarl', 'gmbh', 'snc', 'sas', 'holding', 'group', 'groupe']);
  let words = name.split(/[^A-Za-zÀ-ÿ0-9]+/).filter(Boolean);
  // Drop trailing legal form only: "AG für Baumaschinen" -> AB, "Senn Bau AG" -> SB.
  while (words.length > 1 && legal.has(words[words.length - 1].toLowerCase())) words.pop();
  words = words.filter((w) => !stop.has(w.toLowerCase()));
  if (!words.length) return '?';
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

/**
 * Precise Google Maps directions URL for a company (Karim, 19 Dec 2026:
 * a button next to each company opening the route to it, and it must be
 * precise). Destination is the company name plus its full street address
 * when Jimmy has it — name + address makes Maps resolve the exact place,
 * not just the town. Without a street address it falls back to
 * name + postal code/city (Maps still resolves the business), then canton.
 * No origin: Maps routes from the user's current location.
 */
export function getCompanyMapsUrl(company: Company): string {
  const parts: string[] = [company.name.trim()];
  const address = (company.address || '').trim();
  const postalCity = [company.postal_code, company.city].filter(Boolean).join(' ').trim();
  if (address) {
    parts.push(address);
    // Stored addresses often already end with "6472 Erstfeld"; only add
    // postal/city when the address does not already carry them.
    const addressLower = address.toLowerCase();
    const postalMissing = company.postal_code && !address.includes(company.postal_code);
    const cityMissing = company.city && !addressLower.includes(company.city.toLowerCase());
    if (postalCity && (postalMissing || cityMissing)) parts.push(postalCity);
  } else if (postalCity) {
    parts.push(postalCity);
  } else if (company.canton) {
    parts.push(`canton ${company.canton}`);
  }
  parts.push('Suisse');
  const destination = encodeURIComponent(parts.join(', '));
  return `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`;
}

/** Human-readable precise address line for the expanded company card. */
export function getCompanyAddressLine(company: Company): string | null {
  const address = (company.address || '').trim();
  const postalCity = [company.postal_code, company.city].filter(Boolean).join(' ').trim();
  if (address && postalCity && !address.toLowerCase().includes(postalCity.toLowerCase())) {
    return `${address}, ${postalCity}`;
  }
  return address || postalCity || null;
}
