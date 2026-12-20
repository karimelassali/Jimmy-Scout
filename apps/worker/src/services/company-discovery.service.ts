import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config/env.ts';
import { CANTON_BY_CODE } from '@/packages/types/src/swiss.ts';
import { getLanguageForCanton } from '../scheduler.ts';
import {
  DiscoveryRecord,
  DiscoverySchedulerStatus,
} from '@/packages/types/src/database.ts';
import { supabaseDataService } from './supabase.service.ts';
import { extractLogoUrl, logoSourceWebsite } from './company-logo.ts';

export { extractLogoUrl, logoSourceWebsite, normalizeLogoUrl } from './company-logo.ts';

interface PlaceCandidate {
  id: string;
  name: string;
  website?: string | null;
  phone?: string | null;
  address?: string | null;
  businessStatus?: string | null;
  types?: string[];
  stubEmail?: string | null;
}

export interface DiscoveryStepResult {
  status: 'completed' | 'paused' | 'waiting' | 'quota_reached' | 'blocked' | 'busy' | 'error';
  message: string;
  query?: string;
  canton?: string;
  scanned?: number;
  ready?: number;
  missingEmail?: number;
  duplicates?: number;
  rejected?: number;
  nextRunAt?: string | null;
}

// Relevance scoring for discovered candidates — tightened 12 Nov 2026 after
// a PET-recycling association and a curtain shop reached the ready list:
//   - VETO terms reject outright, whatever the score (off-field activities).
//     The association name check covers "Verein/Verband/Genossenschaft".
//   - Bare "recycling" is not a term at all: only construction-context
//     recycling (aggregate / concrete / building-material recycling) counts.
//     One generic word must never be enough to pass.
//   - Scoring: base 0.50, strong term +0.12 (cap +0.36), generic term +0.03
//     (cap +0.06), website +0.05. One strong term + website = 0.67 (pass);
//     one generic term + website = 0.58 (reject). Threshold stays 0.65.
export const STRONG_RELEVANCE_TERMS = [
  'tiefbau', 'terrassement', 'excavation', 'erdarbeiten', 'demolition', 'démolition',
  'abbruch', 'bauunternehmen', 'bauunternehmung', 'baugeschäft', 'baumaschinen',
  'machine de chantier', 'gravière', 'kieswerk', 'carrière', 'quarry', 'hochbau',
  'strassenbau', 'maurer', 'zimmerei', 'charpente', 'sanitärinstallation',
  'elektroinstallation', 'baustoffrecycling', 'betonrecycling', 'bauschutt',
  'recyclage de matériaux', 'entreprise de construction', 'entreprise générale',
  'general contractor', 'spenglerei', 'dachdecker', 'gerüstbau', 'gipser',
  'plâtrier', 'travaux publics', 'génie civil', 'genio civile',
];

export const GENERIC_RELEVANCE_TERMS = ['construction', 'building'];

export const RELEVANCE_VETO_TERMS = [
  'pet-recycling', 'pet recycling', 'petrecycling', 'plastikrecycling',
  'kunststoffrecycling', 'papierrecycling', 'altpapier',
  'gartenbau', 'pflanzenbau', 'weinbau', 'landwirtschaft', 'agrar', 'agro',
  'dünger', 'pflanzenschutz', 'baumschule', 'gärtnerei', 'landschaftsgestaltung',
  'pest control', 'schädlingsbekämpfung', 'entwesung',
  'vorhänge', 'vorhang', 'rideaux', 'gardinen', 'voilages', 'dekoration', 'décoration',
  'getränke', 'boissons', 'brauerei', 'weinhandel', 'partyservice', 'party-service',
  'événementiel', 'catering', 'berufsorganisation', 'gewerkschaft', 'arbeitnehmer',
  'liquidation',
];

const CONTACT_HINTS = ['contact', 'kontakt', 'contatto', 'impressum', 'mentions-legales', 'about'];

function normalizeHost(value?: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function isPrivateIp(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  const lower = address.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
}

async function assertPublicUrl(rawUrl: string): Promise<URL> {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported website protocol');
  if (url.username || url.password) throw new Error('Credentialed website URLs are not allowed');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || net.isIP(host)) {
    if (!net.isIP(host) || isPrivateIp(host)) throw new Error('Private website address rejected');
  }
  const addresses = await dns.lookup(host, { all: true });
  if (!addresses.length || addresses.some((item) => isPrivateIp(item.address))) {
    throw new Error('Website resolved to a private address');
  }
  return url;
}

export async function fetchPublicHtml(rawUrl: string, redirectCount = 0): Promise<{ html: string; url: URL }> {
  const url = await assertPublicUrl(rawUrl);
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      // Browser UA, not a bot UA: several Swiss SME hosters answer bot UAs
      // with HTTP 510; that silently kills the email/evidence step.
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
  });
  if (response.status >= 300 && response.status < 400) {
    if (redirectCount >= 2) throw new Error('Too many website redirects');
    const location = response.headers.get('location');
    if (!location) throw new Error('Website redirect had no destination');
    return fetchPublicHtml(new URL(location, url).toString(), redirectCount + 1);
  }
  if (!response.ok) throw new Error(`Website returned HTTP ${response.status}`);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    throw new Error('Website did not return HTML');
  }
  const html = (await response.text()).slice(0, 600_000);
  return { html, url };
}

function extractEmails(html: string): string[] {
  const decoded = html
    .replace(/&#64;|\[at\]|\(at\)/gi, '@')
    .replace(/&#46;|\[dot\]|\(dot\)/gi, '.');
  const matches = decoded.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  return Array.from(new Set(matches.map((email) => email.toLowerCase())))
    .filter((email) => !/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(email))
    .filter((email) => !email.includes('example.com'))
    .slice(0, 20);
}

function selectBestEmail(emails: string[], websiteHost: string): string | null {
  if (!emails.length) return null;
  const score = (email: string) => {
    const [local, domain = ''] = email.split('@');
    let value = domain.replace(/^www\./, '') === websiteHost ? 10 : 0;
    if (/^(info|contact|kontakt|office|bureau|commercial|verkauf|admin|hello)$/.test(local)) value += 5;
    if (/^(noreply|no-reply|privacy|datenschutz|webmaster)$/.test(local)) value -= 8;
    return value;
  };
  return [...emails].sort((a, b) => score(b) - score(a))[0] || null;
}

function extractContactLinks(html: string, baseUrl: URL): string[] {
  const links: string[] = [];
  const hrefPattern = /href=["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefPattern.exec(html))) {
    try {
      const candidate = new URL(match[1], baseUrl);
      if (
        candidate.origin === baseUrl.origin &&
        CONTACT_HINTS.some((hint) => candidate.pathname.toLowerCase().includes(hint))
      ) {
        links.push(candidate.toString());
      }
    } catch {}
  }
  return Array.from(new Set(links)).slice(0, 2);
}

async function findPublicBusinessEmail(website: string): Promise<{
  email: string | null;
  evidenceUrl: string | null;
  text: string;
  logoUrl: string | null;
}> {
  const first = await fetchPublicHtml(website);
  // The homepage declares the real logo; grab it in the same scrape that
  // hunts the email so fetched companies arrive with their logo attached.
  let logoUrl = extractLogoUrl(first.html, first.url.toString());
  const host = first.url.hostname.toLowerCase().replace(/^www\./, '');
  let emails = extractEmails(first.html);
  let evidenceUrl = emails.length ? first.url.toString() : null;
  let combinedText = first.html.replace(/<[^>]+>/g, ' ').slice(0, 20_000);

  if (!emails.length) {
    for (const link of extractContactLinks(first.html, first.url)) {
      try {
        const contact = await fetchPublicHtml(link);
        const found = extractEmails(contact.html);
        combinedText += ` ${contact.html.replace(/<[^>]+>/g, ' ').slice(0, 12_000)}`;
        if (!logoUrl) logoUrl = extractLogoUrl(contact.html, contact.url.toString());
        if (found.length) {
          emails = found;
          evidenceUrl = contact.url.toString();
          break;
        }
      } catch {}
    }
  }

  return { email: selectBestEmail(emails, host), evidenceUrl, text: combinedText, logoUrl };
}

/** True when the email literally appears in the page HTML (obfuscations decoded). */
export function emailAppearsInHtml(html: string, email: string): boolean {
  const target = email.trim().toLowerCase();
  if (!target) return false;
  if (extractEmails(html).includes(target)) return true;
  // Spaced obfuscation: "info [at] exemple [dot] ch".
  const despaced = html
    .replace(/&#64;|\[at\]|\(at\)/gi, '@')
    .replace(/&#46;|\[dot\]|\(dot\)/gi, '.')
    .replace(/\s*@\s*/g, '@')
    .replace(/\s*\.\s*/g, '.');
  return extractEmails(despaced).includes(target);
}

/**
 * Agent API evidence gate: fetch the evidence page with the same SSRF-safe
 * fetcher as discovery and report whether the submitted email appears on it
 * (or on a same-origin contact page linked from it). Anti-hallucination:
 * Monty cannot invent an email Jimmy cannot see on the cited page.
 */
export async function verifyEmailOnPage(
  sourceUrl: string,
  email: string
): Promise<{ found: boolean; evidenceUrl: string | null; text: string; logoUrl: string | null }> {
  const first = await fetchPublicHtml(sourceUrl);
  let text = first.html.replace(/<[^>]+>/g, ' ').slice(0, 20_000);
  // Same scrape, second prize: the logo declared on the evidence page.
  // Evidence pages are often /contact, whose header still carries the logo.
  let logoUrl = extractLogoUrl(first.html, first.url.toString());
  if (emailAppearsInHtml(first.html, email)) {
    return { found: true, evidenceUrl: first.url.toString(), text, logoUrl };
  }
  for (const link of extractContactLinks(first.html, first.url)) {
    try {
      const contact = await fetchPublicHtml(link);
      text += ` ${contact.html.replace(/<[^>]+>/g, ' ').slice(0, 12_000)}`;
      if (!logoUrl) logoUrl = extractLogoUrl(contact.html, contact.url.toString());
      if (emailAppearsInHtml(contact.html, email)) {
        return { found: true, evidenceUrl: contact.url.toString(), text, logoUrl };
      }
    } catch {}
  }
  return { found: false, evidenceUrl: null, text, logoUrl };
}

/**
 * Zefix legal-entity check, shared by discovery and the Agent API.
 * Unconfigured Zefix returns true (never rejects), matching the existing
 * discovery behaviour; a configured Zefix returning no active match is false.
 */
export async function verifyCompanyWithZefix(name: string): Promise<boolean> {
  if (!config.zefix.username || !config.zefix.password) return true;
  const auth = Buffer.from(`${config.zefix.username}:${config.zefix.password}`).toString('base64');
  const response = await fetch('https://www.zefix.admin.ch/ZefixPublicREST/api/v1/company/search', {
    method: 'POST', signal: AbortSignal.timeout(12_000), headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ name, activeOnly: true, maxEntries: 5 }),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Zefix verification failed (${response.status})`);
  const payload = (await response.json()) as any;
  return Array.isArray(payload) ? payload.length > 0 : Boolean(payload?.companies?.length || payload?.entries?.length);
}

export function relevanceScore(place: PlaceCandidate, websiteText: string): { score: number; reason: string } {
  const haystack = `${place.name} ${(place.types || []).join(' ')} ${websiteText}`.toLowerCase();
  const host = normalizeHost(place.website || null) || '';
  const veto = RELEVANCE_VETO_TERMS.find((term) => `${haystack} ${host}`.includes(term));
  const nameTokens = place.name.toLowerCase().split(/[\s\-]+/).filter(Boolean);
  const isAssociationName =
    nameTokens.includes('verein') || nameTokens.includes('verband') || nameTokens.includes('genossenschaft');
  if (veto || isAssociationName) {
    const term = veto || 'association name (Verein/Verband/Genossenschaft)';
    return { score: 0, reason: `Off-field activity detected: "${term}" — not construction.` };
  }
  const strong = STRONG_RELEVANCE_TERMS.filter((term) => haystack.includes(term));
  const generic = GENERIC_RELEVANCE_TERMS.filter((term) => haystack.includes(term));
  const score = Math.min(
    0.97,
    0.5 + Math.min(0.36, strong.length * 0.12) + Math.min(0.06, generic.length * 0.03) + (place.website ? 0.05 : 0),
  );
  return {
    score,
    reason: strong.length
      ? `Matched contractor signals: ${strong.slice(0, 4).join(', ')}`
      : generic.length
        ? 'Only generic construction words found — evidence too weak.'
        : 'Found by a targeted contractor search, but website evidence was weak.',
  };
}

export class CompanyDiscoveryService {
  private timerHandle: NodeJS.Timeout | null = null;
  private running = false;

  private providerConfigured(): boolean {
    return Boolean(
      config.googlePlaces.apiKey || config.foursquare.apiKey || config.openStreetMap.overpassUrl ||
      (config.zefix.username && config.zefix.password) || process.env.JIMISCOUT_STUB_EXTERNAL === 'true'
    );
  }

  private async searchFoursquare(query: string, cantonName: string): Promise<PlaceCandidate[]> {
    if (!config.foursquare.apiKey) return [];
    // Railway values are sometimes pasted as `Bearer <key>` or with quotes.
    // Normalize both forms before constructing the Authorization header.
    const serviceKey = config.foursquare.apiKey
      .trim()
      .replace(/^Bearer\s+/i, '')
      .replace(/^['"]|['"]$/g, '');
    const params = new URLSearchParams({ query, near: `${cantonName}, Switzerland`, limit: '20', fields: 'fsq_place_id,name,location,tel,website,categories' });
    const response = await fetch(`https://places-api.foursquare.com/places/search?${params}`, {
      signal: AbortSignal.timeout(15_000),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${serviceKey}`,
        'X-Places-Api-Version': '2025-06-17',
      },
    });
    if (!response.ok) throw new Error(`Foursquare search failed (${response.status})`);
    const payload = (await response.json()) as any;
    return (Array.isArray(payload.results) ? payload.results : []).map((place: any) => ({
      id: `fsq:${place.fsq_place_id}`, name: String(place.name || '').trim(), website: place.website || null,
      phone: place.tel || null, address: place.location?.formatted_address || null,
      businessStatus: null, types: (place.categories || []).map((c: any) => c.name),
    })).filter((place: PlaceCandidate) => place.id && place.name);
  }

  private async searchOpenStreetMap(query: string, cantonCode: string): Promise<PlaceCandidate[]> {
    if (!config.openStreetMap.overpassUrl) return [];
    // The query is "<keyword phrase> <canton> Schweiz". Use the most
    // distinctive word of the keyword phrase for the name match: the longest
    // word, ties going to the last one. E.g. "terrassement" from
    // "entreprise de terrassement", "Baumaschinen" from "Baumaschinen
    // Vermietung", "démolition" from "entreprise de démolition".
    const keywordPhrase = query.split(' ').slice(0, -2).join(' ');
    const words = keywordPhrase.split(/[^A-Za-zÀ-ÿ0-9]+/).filter(Boolean);
    let term = '';
    for (const word of words) {
      if (word.length >= term.length) term = word;
    }
    const keyword = (term || query.split(' ')[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const areaCode = `CH-${cantonCode}`;
    // Search by name only, capped at 100 results. A previous version also
    // returned every office=company in the canton — thousands of irrelevant
    // rows that drowned the real matches and often timed Overpass out.
    const overpassQuery = `[out:json][timeout:25];area["ISO3166-2"="${areaCode}"][admin_level=4]->.searchArea;nwr["name"~"${keyword}",i](area.searchArea);out center tags 100;`;
    const response = await fetch(config.openStreetMap.overpassUrl, {
      method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'text/plain', Accept: 'application/json' }, body: overpassQuery,
    });
    if (!response.ok) throw new Error(`OpenStreetMap search failed (${response.status})`);
    const payload = (await response.json()) as any;
    return (Array.isArray(payload.elements) ? payload.elements : []).map((element: any) => {
      const tags = element.tags || {};
      const address = [tags['addr:street'], tags['addr:housenumber'], tags['addr:postcode'], tags['addr:city']].filter(Boolean).join(' ');
      return { id: `osm:${element.type}/${element.id}`, name: String(tags.name || '').trim(), website: tags.website || tags['contact:website'] || null,
        phone: tags.phone || tags['contact:phone'] || null, address: address || null, businessStatus: null,
        types: [tags.shop, tags.office, tags.industrial, tags.description].filter(Boolean) } as PlaceCandidate;
    }).filter((place: PlaceCandidate) => place.name);
  }

  private async verifyWithZefix(name: string): Promise<boolean> {
    return verifyCompanyWithZefix(name);
  }

  private async searchPlaces(query: string, cantonCode = 'ZH'): Promise<PlaceCandidate[]> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return [
        {
          id: `stub-${query.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
          name: 'Stub Tiefbau AG',
          website: 'https://stub-tiefbau.example',
          phone: '+41 44 000 00 00',
          address: 'Teststrasse 1, 8000 Zürich',
          businessStatus: 'OPERATIONAL',
          types: ['general_contractor'],
          stubEmail: 'info@stub-tiefbau.example',
        },
      ];
    }

    // Run every provider at once and keep whatever succeeds. Previously the
    // providers ran in sequence and a single failure (e.g. Google Places
    // down) threw the whole discovery run away, including the good results
    // from the providers that did answer. Only fail the run when every
    // provider failed.
    const attempts = await Promise.allSettled([
      this.searchGooglePlaces(query),
      this.searchFoursquare(query, query.split(' ').slice(-2, -1)[0] || 'Switzerland'),
      this.searchOpenStreetMap(query, cantonCode),
    ]);
    const providerNames = ['Google Places', 'Foursquare', 'OpenStreetMap'];
    const results: PlaceCandidate[] = [];
    const failures: string[] = [];
    attempts.forEach((attempt, index) => {
      if (attempt.status === 'fulfilled') {
        results.push(...attempt.value);
      } else {
        const reason = attempt.reason?.message || String(attempt.reason);
        failures.push(`${providerNames[index]}: ${reason}`);
        console.warn(`[Discovery] ${providerNames[index]} search failed:`, reason);
      }
    });
    if (!results.length && failures.length) {
      throw new Error(`All company search providers failed: ${failures.join(' | ')}`);
    }
    return results;
  }

  private async searchGooglePlaces(query: string): Promise<PlaceCandidate[]> {
    if (!config.googlePlaces.apiKey) return [];
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': config.googlePlaces.apiKey,
        'X-Goog-FieldMask': [
          'places.id', 'places.displayName', 'places.formattedAddress', 'places.websiteUri',
          'places.nationalPhoneNumber', 'places.businessStatus', 'places.types',
        ].join(','),
      },
      body: JSON.stringify({ textQuery: query, regionCode: 'CH', pageSize: 8 }),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`Google Places search failed (${response.status}): ${detail}`);
    }
    const payload = (await response.json()) as any;
    return (Array.isArray(payload.places) ? payload.places : []).map((place: any) => ({
      id: String(place.id || ''),
      name: String(place.displayName?.text || '').trim(),
      website: place.websiteUri || null,
      phone: place.nationalPhoneNumber || null,
      address: place.formattedAddress || null,
      businessStatus: place.businessStatus || null,
      types: Array.isArray(place.types) ? place.types : [],
    })).filter((place: PlaceCandidate) => place.id && place.name);
  }

  async getStatus(referenceDate = new Date()): Promise<DiscoverySchedulerStatus> {
    const [settings, meta, stats] = await Promise.all([
      supabaseDataService.getSettings(),
      supabaseDataService.getDiscoveryMeta(),
      supabaseDataService.getDiscoveryStats(referenceDate),
    ]);
    let state: DiscoverySchedulerStatus['state'] = 'paused';
    if (!settings.is_active || !(settings.internal_discovery_active ?? settings.discovery_active)) state = 'paused';
    else if (!this.providerConfigured()) state = 'blocked';
    else if (meta.last_error) state = 'failed';
    else if (stats.found_today >= settings.discovery_daily_limit) state = 'quota_reached';
    else if (this.running) state = 'running';
    else if (meta.next_run_at && new Date(meta.next_run_at).getTime() > referenceDate.getTime()) state = 'waiting';
    else state = 'enabled';
    return {
      state,
      provider_configured: this.providerConfigured(),
      ...stats,
      last_run_at: meta.last_run_at || null,
      next_run_at: meta.next_run_at || null,
      last_error: meta.last_error || null,
      last_canton: meta.last_canton || null,
    };
  }

  async executeStep(options?: { manualOverride?: boolean; referenceDate?: Date }): Promise<DiscoveryStepResult> {
    if (this.running) return { status: 'busy', message: 'Une recherche est déjà en cours.' };
    this.running = true;
    const now = options?.referenceDate || new Date();
    try {
      const [settings, meta, stats] = await Promise.all([
        supabaseDataService.getSettings(),
        supabaseDataService.getDiscoveryMeta(),
        supabaseDataService.getDiscoveryStats(now),
      ]);
      // A deliberate one-off dashboard search is useful while the autonomous
      // agent is paused. Scheduled discovery still requires both switches.
      if ((!settings.is_active || !(settings.internal_discovery_active ?? settings.discovery_active)) && !options?.manualOverride) {
        return { status: 'paused', message: 'Activez Jimy et la recherche de sociétés.' };
      }
      if (!this.providerConfigured()) {
        return { status: 'blocked', message: 'Configurez au moins une source de recherche.' };
      }
      if (stats.found_today >= settings.discovery_daily_limit) {
        return { status: 'quota_reached', message: `Limite de recherche du jour atteinte (${stats.found_today}/${settings.discovery_daily_limit}).` };
      }
      if (!options?.manualOverride && meta.next_run_at && new Date(meta.next_run_at).getTime() > now.getTime()) {
        return { status: 'waiting', message: 'En attente de la prochaine recherche.', nextRunAt: meta.next_run_at };
      }

      const cantons = settings.selected_cantons.length ? settings.selected_cantons : ['ZH'];
      const keywords = settings.discovery_keywords.length ? settings.discovery_keywords : ['Tiefbauunternehmen'];
      const cantonIndex = (meta.canton_cursor || 0) % cantons.length;
      const keywordIndex = (meta.keyword_cursor || 0) % keywords.length;
      const cantonCode = cantons[cantonIndex];
      const canton = CANTON_BY_CODE.get(cantonCode);
      const query = `${keywords[keywordIndex]} ${canton?.name || cantonCode} Schweiz`;
      const places = await this.searchPlaces(query, cantonCode);
      const companies = await supabaseDataService.getCompanies();
      let ready = 0;
      let missingEmail = 0;
      let duplicates = 0;
      let rejected = 0;

      for (const place of places.slice(0, Math.max(0, settings.discovery_daily_limit - stats.found_today))) {
        const source: DiscoveryRecord['source'] = process.env.JIMISCOUT_STUB_EXTERNAL === 'true'
          ? 'stub'
          : place.id.startsWith('fsq:') ? 'foursquare'
            : place.id.startsWith('osm:') ? 'openstreetmap' : 'google_places';
        if (await supabaseDataService.hasDiscoverySource(source, place.id)) {
          duplicates++;
          await supabaseDataService.addDiscoveryRecord({
            source,
            source_id: `${place.id}#duplicate#${now.toISOString()}`,
            company_name: place.name,
            canton: cantonCode,
            website: place.website || null,
            phone: place.phone || null,
            address: place.address || null,
            status: 'duplicate',
            confidence: 1,
            reason: 'Previously discovered from the same provider record.',
            query,
          });
          continue;
        }
        if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') {
          rejected++;
          await supabaseDataService.addDiscoveryRecord({
            source, source_id: place.id, company_name: place.name, canton: cantonCode,
            website: place.website || null, phone: place.phone || null, address: place.address || null,
            status: 'rejected', confidence: 0.2, reason: `Business status is ${place.businessStatus}.`, query,
          });
          continue;
        }

        if (source !== 'stub' && !(await this.verifyWithZefix(place.name))) {
          rejected++;
          await supabaseDataService.addDiscoveryRecord({
            source, source_id: place.id, company_name: place.name, canton: cantonCode,
            website: place.website || null, phone: place.phone || null, address: place.address || null,
            status: 'rejected', confidence: 0.3, reason: 'No active matching Swiss legal entity found in Zefix.', query,
          });
          continue;
        }

        let email = place.stubEmail || null;
        let evidenceUrl: string | null = place.stubEmail ? place.website || null : null;
        let websiteText = '';
        let logoUrl: string | null = null;
        if (!email && place.website) {
          try {
            const found = await findPublicBusinessEmail(place.website);
            email = found.email;
            evidenceUrl = found.evidenceUrl;
            websiteText = found.text;
            logoUrl = found.logoUrl;
          } catch {}
        }
        const relevance = relevanceScore(place, websiteText);
        if (relevance.score < 0.65) {
          rejected++;
          await supabaseDataService.addDiscoveryRecord({
            source, source_id: place.id, company_name: place.name, canton: cantonCode,
            website: place.website || null, email, phone: place.phone || null, address: place.address || null,
            status: 'rejected', confidence: relevance.score, reason: relevance.reason,
            evidence_url: evidenceUrl, query,
          });
          continue;
        }
        if (!email) {
          missingEmail++;
          await supabaseDataService.addDiscoveryRecord({
            source, source_id: place.id, company_name: place.name, canton: cantonCode,
            website: place.website || null, phone: place.phone || null, address: place.address || null,
            status: 'missing_email', confidence: relevance.score,
            reason: `${relevance.reason} No public business email was found.`, query,
          });
          continue;
        }

        const host = normalizeHost(place.website);
        const existing = companies.find((company) =>
          company.email.toLowerCase() === email!.toLowerCase() ||
          Boolean(host && normalizeHost(company.website || company.domain) === host)
        );
        if (existing) {
          duplicates++;
          await supabaseDataService.addDiscoveryRecord({
            source, source_id: place.id, company_id: existing.id, company_name: place.name,
            canton: cantonCode, website: place.website || null, email, phone: place.phone || null,
            address: place.address || null, status: 'duplicate', confidence: relevance.score,
            reason: 'Matched an existing company by email or website domain.', evidence_url: evidenceUrl, query,
          });
          continue;
        }

        const company = await supabaseDataService.addCompany({
          name: place.name,
          email,
          verified_email: true,
          canton: cantonCode,
          language: getLanguageForCanton(cantonCode),
          phone: place.phone || null,
          domain: host,
          website: place.website || null,
          logo_url: logoUrl,
          email_source_url: evidenceUrl,
          source,
          source_id: place.id,
          confidence: relevance.score,
          address: place.address || null,
          industry: 'civil_engineering',
          notes: `Autonomously discovered. ${relevance.reason}`,
          discovered_at: now.toISOString(),
          last_contacted_at: null,
        });
        ready++;
        await supabaseDataService.addDiscoveryRecord({
          source, source_id: place.id, company_id: company.id, company_name: place.name,
          canton: cantonCode, website: place.website || null, logo_url: logoUrl, email, phone: place.phone || null,
          address: place.address || null, status: 'ready', confidence: relevance.score,
          reason: relevance.reason, evidence_url: evidenceUrl, query,
        });
      }

      const nextRunAt = new Date(now.getTime() + settings.discovery_interval_minutes * 60_000).toISOString();
      await supabaseDataService.updateDiscoveryMeta({
        last_run_at: now.toISOString(), next_run_at: nextRunAt, last_error: null,
        last_canton: cantonCode, canton_cursor: cantonIndex + 1,
        keyword_cursor: cantonIndex + 1 >= cantons.length ? keywordIndex + 1 : keywordIndex,
      });
      console.log(
        `[Discovery] ${query} (${cantonCode}): ${places.length} scanned, ${ready} ready, ${missingEmail} missing email, ${duplicates} duplicates, ${rejected} rejected. Next run ${nextRunAt}.`
      );
      return {
        status: 'completed',
        message: `${places.length} sociétés vérifiées ; ${ready} prêtes pour les courriels.`,
        query, canton: cantonCode, scanned: places.length, ready, missingEmail,
        duplicates, rejected, nextRunAt,
      };
    } catch (error: any) {
      const message = error?.message || 'Company discovery failed.';
      console.warn('[Discovery] Step failed:', message);
      await supabaseDataService.updateDiscoveryMeta({
        last_run_at: now.toISOString(), last_error: message,
        next_run_at: new Date(now.getTime() + 30 * 60_000).toISOString(),
      });
      return { status: 'error', message };
    } finally {
      this.running = false;
    }
  }

  startDaemonLoop(intervalMs = 5 * 60_000): void {
    if (this.timerHandle) return;
    this.timerHandle = setInterval(() => {
      void this.executeStep().catch((error) =>
        console.warn('[Discovery] Background tick notice:', error?.message)
      );
    }, intervalMs);
  }

  stopDaemonLoop(): void {
    if (this.timerHandle) clearInterval(this.timerHandle);
    this.timerHandle = null;
  }
}

// ---------------------------------------------------------------------------
// Logo backfill for companies already in Targets (19 Dec 2026, Karim: "even
// the current ones should get theirs"). Scrapes each missing-logo firm's own
// website with the same SSRF-safe fetcher, saves the declared logo, and
// falls back to the site's own /favicon.ico when the homepage declares
// nothing usable. Bounded concurrency, one run at a time, failures are
// counted and retried on a later trigger — never fatal, never touches
// outreach/settings, and a firm that already has a logo is never re-scraped.
// ---------------------------------------------------------------------------

export interface LogoBackfillResult {
  status: 'completed' | 'busy';
  checked: number;
  updated: number;
  failed: number;
  skipped: number;
  remaining: number;
}

let logoBackfillRunning = false;
let logoBackfillLastRunAt = 0;

async function fetchFaviconFallback(website: string): Promise<string | null> {
  try {
    const origin = new URL(website).origin;
    const url = await assertPublicUrl(`${origin}/favicon.ico`);
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
      headers: {
        Accept: 'image/*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    const contentType = response.headers.get('content-type') || '';
    // Drain/cancel the body: we only need existence, not the bytes.
    try { await response.body?.cancel(); } catch {}
    if (response.ok && (contentType.startsWith('image/') || contentType.includes('icon'))) {
      return url.toString();
    }
  } catch {}
  return null;
}

export async function backfillMissingCompanyLogos(
  options: { limit?: number; concurrency?: number } = {}
): Promise<LogoBackfillResult> {
  if (logoBackfillRunning) {
    return { status: 'busy', checked: 0, updated: 0, failed: 0, skipped: 0, remaining: 0 };
  }
  logoBackfillRunning = true;
  logoBackfillLastRunAt = Date.now();
  const limit = Math.max(1, Math.min(500, options.limit ?? 200));
  const concurrency = Math.max(1, Math.min(6, options.concurrency ?? 3));
  let checked = 0;
  let updated = 0;
  let failed = 0;
  let skipped = 0;
  try {
    const companies = await supabaseDataService.getCompanies();
    const missing = companies.filter((c) => !c.logo_url);
    const queue = missing.slice(0, limit);
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const company = queue[cursor++];
        const website = logoSourceWebsite(company);
        if (!website) {
          skipped++;
          continue;
        }
        checked++;
        try {
          const page = await fetchPublicHtml(website);
          const logoUrl =
            extractLogoUrl(page.html, page.url.toString()) ||
            (await fetchFaviconFallback(page.url.toString()));
          if (!logoUrl) {
            failed++;
            continue;
          }
          await supabaseDataService.updateCompany(company.id, { logo_url: logoUrl });
          updated++;
        } catch {
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const remaining = Math.max(0, missing.length - updated);
    console.log(
      `[Logos] Backfill: ${checked} scraped, ${updated} logos saved, ${failed} no logo found, ${skipped} no website, ${remaining} still missing.`
    );
    return { status: 'completed', checked, updated, failed, skipped, remaining };
  } finally {
    logoBackfillRunning = false;
  }
}

/**
 * Fire-and-forget trigger for request/startup paths: runs the backfill in
 * the background at most once per `minIntervalMs`, only when some company
 * actually lacks a logo. Opening Targets is enough to heal old rows.
 */
export function maybeBackfillMissingCompanyLogos(minIntervalMs = 30 * 60_000): void {
  if (logoBackfillRunning) return;
  if (Date.now() - logoBackfillLastRunAt < minIntervalMs) return;
  logoBackfillLastRunAt = Date.now();
  void (async () => {
    const companies = await supabaseDataService.getCompanies();
    if (!companies.some((c) => !c.logo_url && logoSourceWebsite(c))) return;
    await backfillMissingCompanyLogos();
  })().catch((error) => console.warn('[Logos] Backfill trigger failed:', error?.message));
}

export const companyDiscoveryService = new CompanyDiscoveryService();
