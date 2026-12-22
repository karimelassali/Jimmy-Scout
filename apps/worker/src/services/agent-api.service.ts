import crypto from 'node:crypto';
import {
  AgentSettings,
  Company,
  DiscoveryRecord,
  SuppressionEntry,
  SwissLanguage,
} from '@/packages/types/src/database.ts';
import { SWISS_CANTON_CODES, normalizeCantonCode } from '@/packages/types/src/swiss.ts';
import { getLanguageForCanton, getSwissDayKey, isSameSwissDay } from '../scheduler.ts';
import { relevanceScore } from './company-discovery.service.ts';
import { normalizeLogoUrl } from './company-logo.ts';
import { normalizeSwissPhone, parseOpeningHours, sanitizeContacts, sanitizeFleet, sanitizeGallery, validCoordinates } from '@/packages/types/src/enrichment.ts';

// Monty ↔ Jimmy Agent API (spec: monty-jimmy-agent-api-spec.md, 15 Dec 2026).
// Pure logic + submit pipeline with injected deps, so everything here is
// unit-testable without HTTP or network. server.ts only wires routes/auth.
// Hard rule: Monty proposes, Jimmy decides. Nothing in this file sends
// email, changes settings, or removes suppressions.

export const AGENT_SOURCE = 'monty_agent' as const;
export const COOLDOWN_DAYS = 30;
export const RELEVANCE_THRESHOLD = 0.65;
export const MAX_CHECK_CANDIDATES = 50;
export const MAX_SUBMIT_CANDIDATES = 25;

export interface AgentCandidate {
  name: string;
  canton?: string | null;
  city?: string | null;
  postal_code?: string | null;
  address?: string | null;
  website?: string | null;
  /** Real logo URL scraped from the company's own site (absolute http(s)). */
  logo_url?: string | null;
  domain?: string | null;
  email?: string | null;
  phone?: string | null;
  language?: string | null;
  industry?: string | null;
  confidence?: number | null;
  phone_source_url?: string | null;
  opening_hours?: unknown;
  fleet?: unknown;
  gallery?: unknown;
  contacts?: unknown;
  latitude?: number | null;
  longitude?: number | null;
  evidence?: {
    source_url?: string | null;
    email_seen_on_source?: boolean;
    found_via?: string | null;
    query?: string | null;
  } | null;
}

export interface AgentSnapshot {
  settings: Pick<
    AgentSettings,
    | 'is_active'
    | 'discovery_active'
    | 'agent_discovery_active'
    | 'outreach_active'
    | 'discovery_daily_limit'
    | 'discovery_keywords'
    | 'selected_cantons'
  >;
  companies: Company[];
  suppressions: SuppressionEntry[];
  discoveryRecords: DiscoveryRecord[];
  /** email (lowercase) -> last contacted ISO timestamp; survives company deletion. */
  contactHistory: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Normalisation & matching (spec §6)
// ---------------------------------------------------------------------------

const LEGAL_SUFFIX_TOKENS = new Set([
  'sa', 'ag', 'sarl', 'gmbh', 'ltd', 'inc', 'snc', 'sas', 'bv', 'nv', 'kg',
  'kgaa', 'ohg', 'eg', 'co', 'cie', 'company', 'holding', 'group', 'groupe',
]);

export function normalizeDomain(value?: string | null): string | null {
  if (!value) return null;
  let raw = String(value).trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('@')) raw = raw.split('@').pop() || '';
  raw = raw.replace(/^https?:\/\//, '').replace(/^www\./, '');
  raw = raw.split(/[/?#]/)[0].split(':')[0].replace(/\.$/, '');
  return raw && raw.includes('.') ? raw : null;
}

export function normalizeEmail(value?: string | null): string | null {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function normalizeCompanyName(value?: string | null): string {
  const folded = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return folded
    .split(' ')
    .filter((token) => token && !LEGAL_SUFFIX_TOKENS.has(token))
    .join(' ');
}

/** Valid canton code for a candidate, or null when it cannot be resolved. */
export function resolveCanton(value?: string | null): string | null {
  if (!value || typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  if (SWISS_CANTON_CODES.has(upper)) return upper;
  // normalizeCantonCode falls back to 'VD' for unknown input; only accept
  // its answer when the input was a recognisable canton name.
  const resolved = normalizeCantonCode(value);
  return resolved !== 'VD' || value.trim().toLowerCase() === 'vaud' ? resolved : null;
}

export function candidateDomain(candidate: AgentCandidate): string | null {
  return (
    normalizeDomain(candidate.domain) ||
    normalizeDomain(candidate.website) ||
    normalizeDomain(candidate.email)
  );
}

function companyDomain(company: Company): string | null {
  return (
    normalizeDomain(company.domain) ||
    normalizeDomain(company.website) ||
    normalizeDomain(company.email)
  );
}

function sameFirm(
  a: { name: string; canton?: string | null; email?: string | null; domain: string | null },
  b: { name: string; canton?: string | null; email?: string | null; domain: string | null }
): boolean {
  const emailA = normalizeEmail(a.email);
  const emailB = normalizeEmail(b.email);
  if (emailA && emailB && emailA === emailB) return true;
  if (a.domain && b.domain && a.domain === b.domain) return true;
  const nameA = normalizeCompanyName(a.name);
  const nameB = normalizeCompanyName(b.name);
  if (!nameA || nameA !== nameB) return false;
  const cantonA = resolveCanton(a.canton) || (a.canton || '').trim().toUpperCase();
  const cantonB = resolveCanton(b.canton) || (b.canton || '').trim().toUpperCase();
  // Name match counts when cantons agree, or when either side has no canton.
  return !cantonA || !cantonB || cantonA === cantonB;
}

function candidateKeys(candidate: AgentCandidate) {
  return {
    name: candidate.name || '',
    canton: candidate.canton,
    email: candidate.email,
    domain: candidateDomain(candidate),
  };
}

// ---------------------------------------------------------------------------
// Auth predicate (spec §8) — Bearer only, timing-safe, scoped by route.
// ---------------------------------------------------------------------------

export type AgentAuthStatus = 'ok' | 'unauthorized' | 'not_configured';

export function agentAuthStatus(
  authorizationHeader: string | undefined,
  configuredToken: string | undefined
): AgentAuthStatus {
  const token = (configuredToken || '').trim();
  if (!token) return 'not_configured';
  const header = String(authorizationHeader || '').trim();
  if (!header.startsWith('Bearer ')) return 'unauthorized';
  const provided = header.slice(7).trim();
  if (!provided) return 'unauthorized';
  const bufA = Buffer.from(provided);
  const bufB = Buffer.from(token);
  if (bufA.length !== bufB.length) return 'unauthorized';
  return crypto.timingSafeEqual(bufA, bufB) ? 'ok' : 'unauthorized';
}

// ---------------------------------------------------------------------------
// Briefing (spec §4.1)
// ---------------------------------------------------------------------------

export interface AgentBriefing {
  run_id: string;
  generated_at: string;
  discovery_enabled: boolean;
  outreach_paused: boolean;
  quota: { daily_limit: number; accepted_today: number; remaining_today: number };
  targets: Array<{ canton: string; keyword: string; language: SwissLanguage; wanted: number }>;
  avoid: { suppressed_domains: string[]; recent_rejection_reasons: string[] };
  rules: {
    business_email_only: boolean;
    evidence_url_required: boolean;
    /** Monty should submit logo_url per candidate; Jimmy also extracts one
        from the evidence page when it is missing. */
    logo_url_requested: boolean;
    phone_requested: boolean;
    fleet_requested: boolean;
    contacts_requested: boolean;
    opening_hours_requested: boolean;
    coordinates_requested: boolean;
    /** Opportunities should carry image_urls (real listing photos, cap 5)
        so Telegram alerts show the machine, not just text. */
    opportunity_image_urls_requested: boolean;
    opportunities_endpoint: string;
    max_submit_per_run: number;
    max_check_per_call: number;
    cooldown_days: number;
  };
}

export function acceptedTodayCount(records: DiscoveryRecord[], now = new Date()): number {
  return records.filter(
    (r) => r.source === AGENT_SOURCE && r.status === 'ready' && isSameSwissDay(r.discovered_at, now)
  ).length;
}

function keywordLanguage(keyword: string): SwissLanguage {
  const k = keyword.toLowerCase();
  if (/(genio civile|impresa|edilizia|costruzioni)/.test(k)) return 'it';
  if (/(terrassement|démolition|demolition|entreprise|chantier|génie|genie)/.test(k)) return 'fr';
  return 'de';
}

export function buildBriefing(snapshot: AgentSnapshot, now = new Date()): AgentBriefing {
  const { settings } = snapshot;
  const dailyLimit = Math.max(0, settings.discovery_daily_limit || 0);
  const acceptedToday = acceptedTodayCount(snapshot.discoveryRecords, now);
  const remaining = Math.max(0, dailyLimit - acceptedToday);
  // Discovery is its own switch: Monty fills the queue while outreach (or
  // the master switch) is paused. Only discovery_active stops the hunt.
  const discoveryEnabled = Boolean(settings.agent_discovery_active ?? settings.discovery_active);
  const outreachPaused = !(settings.is_active && settings.outreach_active);

  // Coverage-aware ordering: cantons with the fewest known companies first,
  // stable in the operator's selected order for ties.
  const coverage = new Map<string, number>();
  for (const company of snapshot.companies) {
    const canton = (company.canton || '').toUpperCase();
    coverage.set(canton, (coverage.get(canton) || 0) + 1);
  }
  const cantons = (settings.selected_cantons?.length ? settings.selected_cantons : ['ZH'])
    .map((canton, index) => ({ canton: canton.toUpperCase(), index }))
    .sort(
      (a, b) =>
        (coverage.get(a.canton) || 0) - (coverage.get(b.canton) || 0) || a.index - b.index
    )
    .map((entry) => entry.canton);
  const keywords = settings.discovery_keywords?.length
    ? settings.discovery_keywords
    : ['Tiefbauunternehmen'];

  const targets: AgentBriefing['targets'] = [];
  if (discoveryEnabled && remaining > 0) {
    const base = Math.floor(remaining / cantons.length);
    let extra = remaining % cantons.length;
    cantons.forEach((canton, index) => {
      const language = getLanguageForCanton(canton);
      const matching = keywords.filter((k) => keywordLanguage(k) === language);
      const pool = matching.length ? matching : keywords;
      const keyword = pool[index % pool.length];
      const wanted = base + (extra > 0 ? 1 : 0);
      if (extra > 0) extra -= 1;
      if (wanted > 0) targets.push({ canton, keyword, language, wanted });
    });
  }

  const suppressedDomains = Array.from(
    new Set(
      snapshot.suppressions
        .map((s) => normalizeDomain(s.domain))
        .filter((d): d is string => Boolean(d))
    )
  ).sort();

  const recentRejectionReasons: string[] = [];
  for (const record of snapshot.discoveryRecords) {
    if (record.status !== 'rejected' && record.status !== 'missing_email') continue;
    if (record.reason && !recentRejectionReasons.includes(record.reason)) {
      recentRejectionReasons.push(record.reason);
    }
    if (recentRejectionReasons.length >= 5) break;
  }

  const swissTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Zurich',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  return {
    run_id: `run_${getSwissDayKey(now)}_${swissTime.replace(':', '')}`,
    generated_at: now.toISOString(),
    discovery_enabled: discoveryEnabled,
    outreach_paused: outreachPaused,
    quota: { daily_limit: dailyLimit, accepted_today: acceptedToday, remaining_today: remaining },
    targets,
    avoid: {
      suppressed_domains: suppressedDomains,
      recent_rejection_reasons: recentRejectionReasons,
    },
    rules: {
      business_email_only: true,
      evidence_url_required: true,
      logo_url_requested: true,
      phone_requested: true,
      fleet_requested: true,
      contacts_requested: true,
      opening_hours_requested: true,
      coordinates_requested: true,
      opportunity_image_urls_requested: true,
      opportunities_endpoint: '/api/agent/opportunities',
      max_submit_per_run: MAX_SUBMIT_CANDIDATES,
      max_check_per_call: MAX_CHECK_CANDIDATES,
      cooldown_days: COOLDOWN_DAYS,
    },
  };
}

// ---------------------------------------------------------------------------
// Candidate check (spec §4.2) — dry run, writes nothing.
// Precedence: suppressed > already_contacted/cooldown > in_queue
//             > duplicate_in_batch > rejected_before > new
// ---------------------------------------------------------------------------

export type CheckVerdict =
  | 'new'
  | 'in_queue'
  | 'already_contacted'
  | 'cooldown'
  | 'suppressed'
  | 'rejected_before'
  | 'duplicate_in_batch';

export interface CheckResult {
  name: string;
  verdict: CheckVerdict;
  reason?: string;
  last_contacted_at?: string;
  cooldown_until?: string;
  company_id?: string;
}

// Rejection reasons Monty can fix and retry (better evidence, next day's
// quota, corrected canton) must not permanently block a firm via
// rejected_before. Only permanent-looking rejections count there.
const PERMANENT_REJECTION_CODES = new Set(['not_in_zefix', 'irrelevant']);

function recordRejectionCode(record: DiscoveryRecord): string | null {
  const match = /^([a-z_]+):/.exec(record.reason || '');
  return match ? match[1] : null;
}

function suppressionFor(
  candidate: AgentCandidate,
  snapshot: AgentSnapshot
): { reason: string } | null {
  const email = normalizeEmail(candidate.email);
  const domain = candidateDomain(candidate);
  for (const s of snapshot.suppressions) {
    if (email && s.email && s.email.trim().toLowerCase() === email) {
      return { reason: String(s.reason || 'suppressed') };
    }
    const suppressedDomain = normalizeDomain(s.domain);
    if (domain && suppressedDomain && suppressedDomain === domain) {
      return { reason: String(s.reason || 'suppressed') };
    }
  }
  const matched = snapshot.companies.find((c) =>
    sameFirm(candidateKeys(candidate), {
      name: c.name, canton: c.canton, email: c.email, domain: companyDomain(c),
    })
  );
  if (matched?.unsubscribed) return { reason: 'unsubscribed' };
  return null;
}

function lastContactedFor(
  candidate: AgentCandidate,
  matched: Company | undefined,
  snapshot: AgentSnapshot
): string | null {
  const candidates = [
    matched?.last_contacted_at,
    normalizeEmail(candidate.email)
      ? snapshot.contactHistory[normalizeEmail(candidate.email)!]
      : null,
    matched?.email ? snapshot.contactHistory[matched.email.toLowerCase()] : null,
  ].filter((v): v is string => Boolean(v));
  if (!candidates.length) return null;
  return candidates.sort((a, b) => b.localeCompare(a))[0];
}

export function checkCandidates(
  candidates: AgentCandidate[],
  snapshot: AgentSnapshot,
  now = new Date()
): CheckResult[] {
  const seen: AgentCandidate[] = [];
  return candidates.map((candidate) => {
    const name = candidate.name || '';
    const keys = candidateKeys(candidate);
    const matched = snapshot.companies.find((c) =>
      sameFirm(keys, { name: c.name, canton: c.canton, email: c.email, domain: companyDomain(c) })
    );

    const suppression = suppressionFor(candidate, snapshot);
    if (suppression) {
      seen.push(candidate);
      return { name, verdict: 'suppressed', reason: suppression.reason, company_id: matched?.id };
    }

    const lastContacted = lastContactedFor(candidate, matched, snapshot);
    if (lastContacted) {
      const cooldownUntil = new Date(
        new Date(lastContacted).getTime() + COOLDOWN_DAYS * 24 * 60 * 60 * 1000
      );
      if (cooldownUntil.getTime() > now.getTime()) {
        seen.push(candidate);
        return {
          name,
          // Company still on file vs. deleted-company contact history only.
          verdict: matched ? 'already_contacted' : 'cooldown',
          last_contacted_at: lastContacted,
          cooldown_until: cooldownUntil.toISOString(),
          company_id: matched?.id,
        };
      }
    }

    if (matched) {
      seen.push(candidate);
      return { name, verdict: 'in_queue', company_id: matched.id };
    }

    if (seen.some((earlier) => sameFirm(keys, candidateKeys(earlier)))) {
      seen.push(candidate);
      return { name, verdict: 'duplicate_in_batch' };
    }
    seen.push(candidate);

    const priorRecord = snapshot.discoveryRecords.find(
      (record) =>
        (record.status === 'rejected' || record.status === 'missing_email' || record.status === 'error') &&
        sameFirm(keys, {
          name: record.company_name,
          canton: record.canton,
          email: record.email,
          domain: normalizeDomain(record.website) || normalizeDomain(record.email),
        }) &&
        // Legacy provider records have no reason code and count as before;
        // Monty records only block when the rejection looks permanent.
        (record.source !== AGENT_SOURCE ||
          (PERMANENT_REJECTION_CODES.has(recordRejectionCode(record) || '') &&
            // Corrected-name retry: a not_in_zefix rejection was about the
            // submitted spelling. Same domain/email with a DIFFERENT exact
            // legal name must be re-checkable, not rejected_before forever.
            !(recordRejectionCode(record) === 'not_in_zefix' &&
              normalizeCompanyName(candidate.name) !== normalizeCompanyName(record.company_name))))
    );
    if (priorRecord) {
      return { name, verdict: 'rejected_before', reason: priorRecord.reason };
    }

    return { name, verdict: 'new' };
  });
}

// ---------------------------------------------------------------------------
// Submit pipeline (spec §4.3 + §5 gates, in order)
// ---------------------------------------------------------------------------

export type RejectReason =
  | 'duplicate'
  | 'suppressed'
  | 'already_contacted'
  | 'not_in_zefix'
  | 'irrelevant'
  | 'missing_email'
  | 'email_not_on_evidence_page'
  | 'invalid_canton'
  | 'quota_reached';

export interface SubmitResultItem {
  name: string;
  verdict: 'accepted' | 'rejected';
  reason?: RejectReason;
  detail?: string;
  company_id?: string;
  status?: 'ready';
}

export interface SubmitResponse {
  accepted: number;
  rejected: number;
  results: SubmitResultItem[];
  quota: { daily_limit: number; accepted_today: number; remaining_today: number };
}

export interface AgentSubmitDeps {
  /** Fetch evidence page (SSRF-safe) and report whether the email appears on it. */
  verifyEvidence: (
    sourceUrl: string,
    email: string
  ) => Promise<{ found: boolean; evidenceUrl: string | null; text: string; logoUrl?: string | null }>;
  /** True when an active Zefix entity matches (or Zefix is unconfigured). */
  verifyZefix: (name: string) => Promise<boolean>;
  relevance?: (
    candidate: AgentCandidate,
    websiteText: string
  ) => { score: number; reason: string };
  addCompany: (company: Record<string, unknown>) => Promise<Company>;
  addDiscoveryRecord: (
    record: Omit<DiscoveryRecord, 'id' | 'discovered_at'>
  ) => Promise<DiscoveryRecord>;
  audit: (action: string, details: string, entityId?: string | null) => Promise<unknown>;
}

function defaultRelevance(candidate: AgentCandidate, websiteText: string) {
  return relevanceScore(
    {
      id: `monty:${candidateDomain(candidate) || candidate.name}`,
      name: candidate.name,
      website: candidate.website || null,
      types: candidate.industry ? [candidate.industry] : [],
    } as any,
    websiteText
  );
}

export async function submitCandidates(
  runId: string,
  candidates: AgentCandidate[],
  snapshot: AgentSnapshot,
  deps: AgentSubmitDeps,
  now = new Date()
): Promise<SubmitResponse> {
  const relevance = deps.relevance || defaultRelevance;
  const dailyLimit = Math.max(0, snapshot.settings.discovery_daily_limit || 0);
  let acceptedToday = acceptedTodayCount(snapshot.discoveryRecords, now);
  const results: SubmitResultItem[] = [];
  // Working copy: accepted firms join the known set so a later item in the
  // same batch matching them is a duplicate, and checks stay consistent.
  const working: AgentSnapshot = { ...snapshot, companies: [...snapshot.companies] };

  const recordOutcome = async (
    candidate: AgentCandidate,
    index: number,
    status: DiscoveryRecord['status'],
    reason: string,
    confidence: number,
    companyId?: string | null,
    logoUrl?: string | null
  ) => {
    await deps.addDiscoveryRecord({
      source: AGENT_SOURCE,
      // Unique per attempt: addDiscoveryRecord dedupes on (source, source_id),
      // and a rejected attempt must never swallow a later accepted record.
      source_id: `monty:${runId}:${index}:${candidateDomain(candidate) || normalizeEmail(candidate.email) || normalizeCompanyName(candidate.name)}`,
      company_id: companyId || null,
      company_name: candidate.name,
      canton: resolveCanton(candidate.canton) || (candidate.canton || 'CH').toUpperCase(),
      website: candidate.website || null,
      logo_url: normalizeLogoUrl(logoUrl) || normalizeLogoUrl(candidate.logo_url),
      email: normalizeEmail(candidate.email),
      phone: candidate.phone || null,
      address: candidate.address || null,
      status,
      confidence,
      reason,
      evidence_url: candidate.evidence?.source_url || null,
      query: candidate.evidence?.query || runId,
    });
  };

  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    const name = candidate.name || '';
    const email = normalizeEmail(candidate.email);
    const domain = candidateDomain(candidate);
    const canton = resolveCanton(candidate.canton);
    const keys = candidateKeys(candidate);
    const matched = working.companies.find((c) =>
      sameFirm(keys, { name: c.name, canton: c.canton, email: c.email, domain: companyDomain(c) })
    );

    const reject = async (
      reason: RejectReason,
      detail: string,
      status: DiscoveryRecord['status'] = 'rejected',
      confidence = 0
    ) => {
      results.push({ name, verdict: 'rejected', reason, detail, company_id: matched?.id });
      await recordOutcome(candidate, index, status, `${reason}: ${detail}`, confidence, matched?.id);
    };

    // Gate 1 — suppression always wins.
    const suppression = suppressionFor(candidate, working);
    if (suppression) {
      await reject('suppressed', `Suppressed (${suppression.reason}).`, 'rejected');
      continue;
    }

    // Gate 2 — duplicate / contact history / cooldown.
    const lastContacted = lastContactedFor(candidate, matched, working);
    const cooldownUntil = lastContacted
      ? new Date(new Date(lastContacted).getTime() + COOLDOWN_DAYS * 24 * 60 * 60 * 1000)
      : null;
    if (cooldownUntil && cooldownUntil.getTime() > now.getTime()) {
      await reject(
        'already_contacted',
        `Contacted ${lastContacted}; cooldown until ${cooldownUntil.toISOString()}.`,
        'duplicate'
      );
      continue;
    }
    if (matched) {
      await reject('duplicate', 'Already known to Jimmy (email/domain/name match).', 'duplicate');
      continue;
    }

    // Validation gates (closed-list reasons).
    if (!email) {
      await reject('missing_email', 'No valid public business email submitted.', 'missing_email');
      continue;
    }
    if (!canton) {
      await reject('invalid_canton', `Unrecognised canton: ${candidate.canton || '(missing)'}.`);
      continue;
    }

    // Gate 3 — evidence: the email must literally appear on the evidence page.
    const sourceUrl = candidate.evidence?.source_url?.trim();
    if (!sourceUrl) {
      await reject('email_not_on_evidence_page', 'No evidence.source_url submitted.');
      continue;
    }
    let evidence: { found: boolean; evidenceUrl: string | null; text: string; logoUrl?: string | null };
    try {
      evidence = await deps.verifyEvidence(sourceUrl, email);
    } catch (err: any) {
      await reject(
        'email_not_on_evidence_page',
        `Evidence page could not be verified: ${err?.message || 'fetch failed'}.`
      );
      continue;
    }
    if (!evidence.found) {
      await reject(
        'email_not_on_evidence_page',
        'Submitted email does not appear on the evidence page.'
      );
      continue;
    }

    // Gate 4 — Zefix legal entity (unconfigured Zefix never rejects; a
    // Zefix outage is noted but does not fabricate a rejection).
    let zefixWarning: string | null = null;
    try {
      const inZefix = await deps.verifyZefix(name);
      if (!inZefix) {
        await reject('not_in_zefix', 'No active matching Swiss legal entity found in Zefix.');
        continue;
      }
    } catch (err: any) {
      zefixWarning = `Zefix check unavailable: ${err?.message || 'error'}`;
    }

    // Gate 5 — relevance.
    const rel = relevance(candidate, evidence.text || '');
    if (rel.score < RELEVANCE_THRESHOLD) {
      await reject('irrelevant', rel.reason, 'rejected', rel.score);
      continue;
    }

    // Gate 6 — quota. Only accepted firms consume it; rejections never do.
    if (acceptedToday >= dailyLimit) {
      await reject(
        'quota_reached',
        `Daily limit ${dailyLimit} already reached (${acceptedToday} accepted today).`,
        'rejected',
        rel.score
      );
      continue;
    }

    const website = candidate.website?.trim() || (domain ? `https://${domain}` : null);
    const company = await deps.addCompany({
      name: name.trim(),
      email,
      verified_email: true,
      canton,
      language:
        candidate.language === 'de' || candidate.language === 'fr' || candidate.language === 'it'
          ? candidate.language
          : getLanguageForCanton(canton),
      phone: normalizeSwissPhone(candidate.phone) || candidate.phone?.trim() || null,
      phone_source_url: candidate.phone_source_url || candidate.evidence?.source_url || null,
      opening_hours: parseOpeningHours(candidate.opening_hours, candidate.evidence?.source_url),
      fleet: sanitizeFleet(candidate.fleet),
      gallery: sanitizeGallery(candidate.gallery),
      contacts: sanitizeContacts(candidate.contacts),
      ...(validCoordinates(candidate.latitude, candidate.longitude) || { latitude: null, longitude: null }),
      domain,
      website,
      // Monty's scraped logo first; Jimmy's own extraction from the
      // evidence page as the safety net, so a fetched firm is never
      // logo-less just because one side missed it.
      logo_url: normalizeLogoUrl(candidate.logo_url) || normalizeLogoUrl(evidence.logoUrl),
      email_source_url: evidence.evidenceUrl || sourceUrl,
      source: AGENT_SOURCE,
      source_id: domain || email,
      confidence:
        typeof candidate.confidence === 'number' ? candidate.confidence : rel.score,
      address: candidate.address?.trim() || null,
      postal_code: candidate.postal_code?.trim() || null,
      city: candidate.city?.trim() || null,
      industry: candidate.industry?.trim() || 'civil_engineering',
      notes: `Submitted by Monty agent (run ${runId}). ${rel.reason}${zefixWarning ? ` ${zefixWarning}.` : ''}`,
      discovered_at: now.toISOString(),
      last_contacted_at: null,
      stock_status: 'unknown',
    });
    working.companies.unshift(company);
    acceptedToday += 1;
    results.push({ name, verdict: 'accepted', company_id: company.id, status: 'ready' });
    await recordOutcome(candidate, index, 'ready', rel.reason, rel.score, company.id, company.logo_url);
  }

  const response: SubmitResponse = {
    accepted: results.filter((r) => r.verdict === 'accepted').length,
    rejected: results.filter((r) => r.verdict === 'rejected').length,
    results,
    quota: {
      daily_limit: dailyLimit,
      accepted_today: acceptedToday,
      remaining_today: Math.max(0, dailyLimit - acceptedToday),
    },
  };

  await deps.audit(
    'monty_agent_submit',
    `Run ${runId}: submitted ${candidates.length}, accepted ${response.accepted}, rejected ${response.rejected} (${results
      .filter((r) => r.verdict === 'rejected')
      .map((r) => `${r.name}:${r.reason}`)
      .join(', ') || 'none'}).`,
    runId
  );

  return response;
}

// ---------------------------------------------------------------------------
// Idempotency (spec §4.3) — in-memory v1 with TTL. After a restart the
// duplicate gate still prevents double-adding the same firm.
// ---------------------------------------------------------------------------

export class IdempotencyStore {
  private entries = new Map<string, { response: SubmitResponse; expiresAt: number }>();

  constructor(private ttlMs = 7 * 24 * 60 * 60 * 1000) {}

  get(key: string, now = Date.now()): SubmitResponse | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return null;
    }
    return entry.response;
  }

  set(key: string, response: SubmitResponse, now = Date.now()): void {
    this.entries.set(key, { response, expiresAt: now + this.ttlMs });
  }
}

export async function submitWithIdempotency(
  store: IdempotencyStore,
  idempotencyKey: string | null,
  run: () => Promise<SubmitResponse>
): Promise<{ response: SubmitResponse; replayed: boolean }> {
  if (idempotencyKey) {
    const cached = store.get(idempotencyKey);
    if (cached) return { response: cached, replayed: true };
  }
  const response = await run();
  if (idempotencyKey) store.set(idempotencyKey, response);
  return { response, replayed: false };
}
