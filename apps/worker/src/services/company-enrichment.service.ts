// Enrichment scraper (Gemini upgrades): one bounded pass over a company's
// own site collecting phone, opening hours, fleet, gallery, decision
// makers and sale signals. Same SSRF-safe fetcher as discovery. Manual
// corrections win: backfill only fills empty fields, never overwrites.
import type { Company, Opportunity } from '@/packages/types/src/database.ts';
import {
  FLEET_PAGE_HINTS, SALE_HINTS, detectSignal, extractContactsFromText,
  extractFleetFromText, extractGalleryFromHtml, extractMachineImages, extractOpeningHoursFromHtml,
  extractSwissPhones, findMachineDetailUrl, htmlToText, normalizeSwissPhone,
  sanitizeFleet, unsoldFleet, validCoordinates,
} from '@/packages/types/src/enrichment.ts';
import { fetchPublicHtml } from './company-discovery.service.ts';
import { logoSourceWebsite } from './company-logo.ts';
import { supabaseDataService } from './supabase.service.ts';
import { telegramService } from './telegram.service.ts';

const CONTACT_HINTS = ['contact', 'kontakt', 'contatto', 'impressum', 'team', 'equipe', 'équipe', 'uber-uns', 'über-uns', 'about', 'entreprise', 'firma'];
function discoverLinks(html: string, base: URL, hints: string[], max: number): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1], base);
      if (u.origin !== base.origin) continue;
      const path = decodeURIComponent(u.pathname).toLowerCase();
      if (hints.some((h) => path.includes(h))) out.push(u.toString());
    } catch {}
  }
  return [...new Set(out)].slice(0, max);
}
async function geminiFleet(text: string, sourceUrl: string) {
  if (!process.env.GEMINI_API_KEY) return null;
  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const res = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash',
      contents: `Extract ONLY machinery explicitly named in this company website text. Return JSON array of {"brand","model","category","evidence"}; empty array if none. Never invent.\n\n${text.slice(0, 12000)}`,
    });
    const raw = String((res as any).text || '').replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(raw);
    const fleet = sanitizeFleet((Array.isArray(parsed) ? parsed : []).map((f: any) => ({ ...f, source_url: sourceUrl, confidence: 0.85 })));
    return fleet.length ? fleet : null;
  } catch { return null; }
}
export interface EnrichmentResult { checked: boolean; patch: Partial<Company>; opportunities: Opportunity[]; }
export async function scrapeCompanyEnrichment(company: Company): Promise<EnrichmentResult> {
  const website = logoSourceWebsite(company);
  if (!website) return { checked: false, patch: {}, opportunities: [] };
  const patch: Partial<Company> = { enrichment_checked_at: new Date().toISOString() };
  const opportunities: Opportunity[] = [];
  const home = await fetchPublicHtml(website);
  const pages = [{ html: home.html, url: home.url.toString() }];
  const fleetLinks = discoverLinks(home.html, home.url, FLEET_PAGE_HINTS, 2);
  const contactLinks = discoverLinks(home.html, home.url, CONTACT_HINTS, 2);
  const saleLinks = discoverLinks(home.html, home.url, SALE_HINTS, 2);
  for (const link of [...new Set([...fleetLinks, ...contactLinks, ...saleLinks])].slice(0, 5)) {
    try { const p = await fetchPublicHtml(link); pages.push({ html: p.html, url: p.url.toString() }); } catch {}
  }
  // Common fleet paths when nav discovery found nothing.
  if (!fleetLinks.length) {
    for (const path of ['/maschinenpark', '/parc-machines', '/fuhrpark', '/nos-machines']) {
      try { const p = await fetchPublicHtml(new URL(path, home.url).toString()); pages.push({ html: p.html, url: p.url.toString() }); break; } catch {}
    }
  }
  for (const page of pages) {
    const text = htmlToText(page.html);
    if (!company.phone && !patch.phone) {
      const phones = extractSwissPhones(page.html);
      if (phones.length) { patch.phone = phones[0]; patch.phone_source_url = page.url; }
    }
    if (!company.opening_hours && !patch.opening_hours) {
      const hours = extractOpeningHoursFromHtml(page.html, page.url);
      if (hours) patch.opening_hours = { ...hours, checked_at: new Date().toISOString() };
    }
    if (!(company.contacts || []).length && !patch.contacts) {
      const contacts = extractContactsFromText(text, page.url);
      if (contacts.length) patch.contacts = contacts;
    }
    const isFleetPage = FLEET_PAGE_HINTS.some((h) => page.url.toLowerCase().includes(h));
    if (!(company.fleet || []).length && isFleetPage) {
      const fleet = (await geminiFleet(text, page.url)) || extractFleetFromText(text, page.url);
      if (fleet.length) patch.fleet = fleet;
      if (!(company.gallery || []).length && !patch.gallery) {
        const gallery = extractGalleryFromHtml(page.html, page.url);
        if (gallery.length) patch.gallery = gallery;
      }
    }
    const signal = detectSignal(`${page.url} ${text.slice(0, 4000)}`);
    if (signal && SALE_HINTS.some((h) => page.url.toLowerCase().includes(h))) {
      // Skip machines stamped VERKAUFT/VENDU/sold on the page itself;
      // if every named machine is sold, this page is not an opportunity.
      const fleet = unsoldFleet(text, extractFleetFromText(text, page.url));
      if (fleet.length) {
        const machine = `${fleet[0].brand}${fleet[0].model ? ' ' + fleet[0].model : ''}`;
        const price = /CHF\s?([\d'’\s]{3,})/i.exec(text)?.[1];
        // Link the exact machine page when the sale index links to it;
        // the general index only when no detail page is named.
        const detailUrl = findMachineDetailUrl(page.html, page.url, fleet[0].brand, fleet[0].model);
        // Offer photos for the Telegram alert: the exact machine page's
        // own pictures first; the sale index only as fallback.
        let imageUrls = extractMachineImages(page.html, page.url);
        if (detailUrl && detailUrl !== page.url) {
          try {
            const detail = await fetchPublicHtml(detailUrl);
            const detailImages = extractMachineImages(detail.html, detail.url.toString());
            if (detailImages.length) imageUrls = detailImages;
          } catch {}
        }
        opportunities.push({ id: '', company_id: company.id, company_name: company.name, canton: company.canton,
          machine, signal, source_url: detailUrl || page.url, published_at: null, detected_at: new Date().toISOString(),
          price_chf: price ? Number(price.replace(/[^\d]/g, '')) || null : null, price_raw: price ? `CHF ${price.trim()}` : null,
          status: 'new', evidence: fleet[0].evidence || text.slice(0, 300),
          image_url: imageUrls[0] || null, image_urls: imageUrls });
      }
    }
  }
  if (!(company.fleet || []).length && !patch.fleet) {
    const fleet = extractFleetFromText(htmlToText(home.html), home.url.toString());
    if (fleet.length) patch.fleet = fleet;
  }
  return { checked: true, patch, opportunities };
}

let running = false; let lastRunAt = 0;
export async function backfillCompanyEnrichment(options: { limit?: number; force?: boolean; notify?: boolean } = {}) {
  if (running) return { status: 'busy' as const, checked: 0, updated: 0, failed: 0, opportunities: 0, remaining: 0 };
  running = true; lastRunAt = Date.now();
  let checked = 0, updated = 0, failed = 0, opps = 0;
  try {
    const companies = await supabaseDataService.getCompanies();
    const needs = companies.filter((c) => logoSourceWebsite(c) && (options.force ||
      !c.phone || !c.opening_hours || !(c.fleet || []).length || !(c.contacts || []).length));
    for (const company of needs.slice(0, Math.min(200, options.limit ?? 70))) {
      checked++;
      try {
        const { patch, opportunities } = await scrapeCompanyEnrichment(company);
        // Geocode only when address known and coords missing (Nominatim, no key).
        if ((company.latitude == null || company.longitude == null) && company.address) {
          const geo = await geocodeAddress([company.address, company.postal_code, company.city, 'Suisse'].filter(Boolean).join(', '));
          if (geo) { patch.latitude = geo.latitude; patch.longitude = geo.longitude; }
        }
        if (Object.keys(patch).length > 1) { await supabaseDataService.updateCompany(company.id, patch); updated++; }
        else await supabaseDataService.updateCompany(company.id, patch);
        for (const opp of opportunities) {
          const { created } = await supabaseDataService.addOpportunity(opp);
          if (created) { opps++; if (options.notify) await telegramService.sendOpportunityAlert(opp).catch(() => null); }
        }
      } catch { failed++; }
    }
    return { status: 'completed' as const, checked, updated, failed, opportunities: opps, remaining: Math.max(0, needs.length - checked) };
  } finally { running = false; }
}
export function maybeBackfillCompanyEnrichment(minIntervalMs = 6 * 3600e3): void {
  if (running || Date.now() - lastRunAt < minIntervalMs) return;
  lastRunAt = Date.now();
  void backfillCompanyEnrichment().catch((e) => console.warn('[Enrichment] backfill failed:', e?.message));
}
export async function geocodeAddress(address: string) {
  const base = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
  try {
    const url = `${base}?format=json&limit=1&countrycodes=ch&q=${encodeURIComponent(address)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'JimmyScout/1.0 (jimyexport.ch)' } });
    if (!res.ok) return null;
    const data = await res.json() as any[];
    return data?.length ? validCoordinates(data[0].lat, data[0].lon) : null;
  } catch { return null; }
}
/** Due-callback Telegram reminders; deduped per call log. Code path only —
    caller decides when to run it (worker tick), never sends on import. */
export async function sendDueCallbackReminders(now = new Date()): Promise<number> {
  const { dueCallbacks } = await import('@/packages/types/src/enrichment.ts');
  const companies = await supabaseDataService.getCompanies();
  let sent = 0;
  for (const { company, log } of dueCallbacks(companies, now)) {
    if (new Date(log.callback_at!).getTime() > now.getTime()) continue;
    if (!(await supabaseDataService.markCallbackReminderSent(log.id))) continue;
    const r = await telegramService.sendCallbackReminder(company.name, normalizeSwissPhone(company.phone), log.note || null).catch(() => null);
    if (r?.success) sent++;
  }
  return sent;
}
