// Pure enrichment logic (Gemini upgrades, Dec 2026): phone/hours/fleet/
// contacts/opportunities/score/calculator/market stats. No I/O, no React —
// shared by worker, server, frontend and unit tests. Rule everywhere:
// unknown stays unknown; nothing here invents a fact.
import type {
  Company, ContactPerson, FleetItem, GalleryImage, MarketListing,
  OpeningHours, Opportunity, OpportunitySignal, ProfitCalculation,
} from './database.ts';

// ---------- Swiss phone ----------
export function normalizeSwissPhone(value?: string | null): string | null {
  if (!value) return null;
  let digits = String(value).replace(/[^\d+]/g, '');
  if (digits.startsWith('0041')) digits = '+41' + digits.slice(4);
  else if (digits.startsWith('41') && digits.length === 11) digits = '+' + digits;
  else if (digits.startsWith('0') && digits.length === 10) digits = '+41' + digits.slice(1);
  if (!/^\+41[1-9]\d{8}$/.test(digits)) return null;
  const n = digits.slice(3);
  return `+41 ${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5, 7)} ${n.slice(7, 9)}`;
}
export function telHref(phone?: string | null): string | null {
  const n = normalizeSwissPhone(phone);
  return n ? `tel:${n.replace(/\s/g, '')}` : null;
}
export function extractSwissPhones(html: string): string[] {
  const text = html.replace(/<[^>]+>/g, ' ');
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:\+41|0041|0)\s?\(?0?\)?[\s./-]?\d{2}[\s./-]?\d{3}[\s./-]?\d{2}[\s./-]?\d{2}/g)) {
    const n = normalizeSwissPhone(m[0]);
    if (n) found.add(n);
  }
  for (const m of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const n = normalizeSwissPhone(decodeURIComponent(m[1]));
    if (n) found.add(n);
  }
  return [...found].slice(0, 5);
}

// ---------- Opening hours ----------
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES: Record<string, string> = {
  monday: 'mon', montag: 'mon', lundi: 'mon', lunedi: 'mon', 'lunedì': 'mon', mo: 'mon', lu: 'mon',
  tuesday: 'tue', dienstag: 'tue', mardi: 'tue', martedi: 'tue', 'martedì': 'tue', di: 'tue', ma: 'tue',
  wednesday: 'wed', mittwoch: 'wed', mercredi: 'wed', mercoledi: 'wed', 'mercoledì': 'wed', mi: 'wed', me: 'wed',
  thursday: 'thu', donnerstag: 'thu', jeudi: 'thu', giovedi: 'thu', 'giovedì': 'thu', do: 'thu', je: 'thu',
  friday: 'fri', freitag: 'fri', vendredi: 'fri', venerdi: 'fri', 'venerdì': 'fri', fr: 'fri', ve: 'fri',
  saturday: 'sat', samstag: 'sat', samedi: 'sat', sabato: 'sat', sa: 'sat',
  sunday: 'sun', sonntag: 'sun', dimanche: 'sun', domenica: 'sun', so: 'sun', di2: 'sun',
};
function parseTimeRange(raw: string): { open: string; close: string } | null {
  const m = raw.match(/(\d{1,2})[:h.](\d{2})?\s*[-–—àa]\s*(\d{1,2})[:h.](\d{2})?/i);
  if (!m) return null;
  const pad = (h: string, min?: string) => `${h.padStart(2, '0')}:${(min || '00').padStart(2, '0')}`;
  const open = pad(m[1], m[2]); const close = pad(m[3], m[4]);
  if (open >= '24:00' || close > '24:00' || open === close) return null;
  return { open, close };
}
/** Parse schema.org openingHours strings ("Mo-Fr 08:00-17:00") + JSON-LD. */
export function parseOpeningHours(input: unknown, sourceUrl?: string | null): OpeningHours | null {
  const weekly: OpeningHours['weekly'] = {};
  const add = (days: string[], range: { open: string; close: string }) => {
    for (const d of days) (weekly[d] ||= []).push(range);
  };
  const handleString = (raw: string) => {
    for (const part of raw.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
      const range = parseTimeRange(part);
      if (!range) continue;
      const dayPart = part.slice(0, part.search(/\d/)).trim().toLowerCase();
      const tokens = dayPart.split(/[-–—\s]+/).filter(Boolean)
        .map((t) => DAY_NAMES[t] || ({ mo: 'mon', tu: 'tue', we: 'wed', th: 'thu', su: 'sun' } as any)[t])
        .filter(Boolean) as string[];
      if (!tokens.length) continue;
      if (tokens.length >= 2 && /[-–—]/.test(dayPart)) {
        const order = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
        const a = order.indexOf(tokens[0]); const b = order.indexOf(tokens[tokens.length - 1]);
        if (a >= 0 && b >= a) add(order.slice(a, b + 1), range);
      } else add(tokens, range);
    }
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'string') handleString(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as any;
      if (o.openingHours) walk(o.openingHours);
      if (o.openingHoursSpecification) walk(o.openingHoursSpecification);
      if (o.dayOfWeek && o.opens && o.closes) {
        const days = (Array.isArray(o.dayOfWeek) ? o.dayOfWeek : [o.dayOfWeek])
          .map((d: string) => DAY_NAMES[String(d).split('/').pop()!.toLowerCase()]).filter(Boolean);
        const range = parseTimeRange(`${o.opens}-${o.closes}`);
        if (days.length && range) add(days, range);
      }
      for (const val of Object.values(o)) if (val && typeof val === 'object') walk(val);
    }
  };
  walk(input);
  return Object.keys(weekly).length ? { weekly, source_url: sourceUrl || null } : null;
}
export function extractOpeningHoursFromHtml(html: string, sourceUrl: string): OpeningHours | null {
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const parsed = parseOpeningHours(JSON.parse(m[1]), sourceUrl); if (parsed) return parsed; } catch {}
  }
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const lines = text.match(/(?:Mo|Di|Mi|Do|Fr|Sa|So|Lu|Ma|Me|Je|Ve|Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag)[a-zàéè]*\s*(?:[-–]\s*[A-Za-zàéè]+)?\s*:?\s*\d{1,2}[:h.]\d{0,2}\s*[-–—]\s*\d{1,2}[:h.]\d{0,2}/gi);
  if (lines?.length) return parseOpeningHours(lines, sourceUrl);
  return null;
}
/** French open-now label in Europe/Zurich; null when hours unknown. */
export function openingHoursLabel(hours: OpeningHours | null | undefined, now = new Date()): string | null {
  if (!hours?.weekly || !Object.keys(hours.weekly).length) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  const wd = parts.find((p) => p.type === 'weekday')!.value.toLowerCase().slice(0, 3);
  const cur = `${parts.find((p) => p.type === 'hour')!.value}:${parts.find((p) => p.type === 'minute')!.value}`;
  const today = hours.weekly[wd] || [];
  for (const r of today) if (cur >= r.open && cur < r.close) return `Ouvert maintenant · ferme à ${r.close.replace(':', 'h')}`;
  const later = today.find((r) => r.open > cur);
  if (later) return `Ouvre aujourd’hui à ${later.open.replace(':', 'h')}`;
  const idx = DAY_KEYS.indexOf(wd);
  for (let i = 1; i <= 7; i++) {
    const day = DAY_KEYS[(idx + i) % 7];
    const ranges = hours.weekly[day];
    if (ranges?.length) {
      const fr = { mon: 'lundi', tue: 'mardi', wed: 'mercredi', thu: 'jeudi', fri: 'vendredi', sat: 'samedi', sun: 'dimanche' }[day];
      return i === 1 ? `Ouvre demain à ${ranges[0].open.replace(':', 'h')}` : `Ouvre ${fr} à ${ranges[0].open.replace(':', 'h')}`;
    }
  }
  return null;
}

// ---------- Fleet ----------
export const MACHINERY_BRANDS = ['Caterpillar', 'CAT', 'Komatsu', 'Kubota', 'Volvo', 'Hitachi', 'Liebherr', 'JCB', 'Case', 'New Holland', 'Takeuchi', 'Yanmar', 'Wacker Neuson', 'Bobcat', 'Manitou', 'Merlo', 'Scania', 'MAN', 'Mercedes-Benz', 'Iveco', 'Renault Trucks', 'DAF', 'Fendt', 'John Deere', 'Mecalac', 'Ammann', 'Bomag', 'Hamm', 'Kobelco', 'Doosan', 'Hyundai', 'Sany', 'XCMG', 'Terex', 'Genie', 'Haulotte', 'Kramer', 'Weidemann', 'Avant', 'Multione', 'Hidromek', 'Atlas', 'Sennebogen', 'Fuchs', 'Kubota'];
export const FLEET_PAGE_HINTS = ['maschinenpark', 'fuhrpark', 'parc-machines', 'parc_machines', 'nos-machines', 'parco-macchine', 'equipements', 'équipements', 'machines', 'maschinen', 'flotte', 'fleet', 'materiel', 'matériel'];
export function htmlToText(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}
/** Deterministic brand+model extraction; model only when adjacent token looks like one. */
export function extractFleetFromText(text: string, sourceUrl: string, now = new Date()): FleetItem[] {
  const items = new Map<string, FleetItem>();
  for (const brand of MACHINERY_BRANDS) {
    const re = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b\\s*([A-Z]{0,3}\\d{2,4}[A-Z]{0,3}(?:[-/][A-Z0-9]{1,4})?)?`, 'gi');
    for (const m of text.matchAll(re)) {
      const model = m[1]?.toUpperCase() || null;
      if (!model && brand === 'CAT') continue; // bare "cat" is noise
      const key = `${brand.toLowerCase()}|${model || ''}`;
      if (!items.has(key)) items.set(key, {
        brand: brand === 'CAT' ? 'Caterpillar' : brand, model, category: guessCategory(text, m.index || 0),
        source_url: sourceUrl, evidence: text.slice(Math.max(0, (m.index || 0) - 60), (m.index || 0) + 80).trim(),
        detected_at: now.toISOString(), confidence: model ? 0.8 : 0.55, status: 'shown_on_website',
      });
      if (items.size >= 30) return [...items.values()];
    }
  }
  return [...items.values()];
}
function guessCategory(text: string, at: number): string | null {
  const ctx = text.slice(Math.max(0, at - 120), at + 120).toLowerCase();
  if (/mini[- ]?pelle|minibagger|mini[- ]?excav/.test(ctx)) return 'Mini-pelle';
  if (/pelle|bagger|excavat/.test(ctx)) return 'Pelle';
  if (/chargeuse|radlader|wheel loader/.test(ctx)) return 'Chargeuse';
  if (/camion|lkw|truck|benne|kipper/.test(ctx)) return 'Camion';
  if (/tombereau|dumper|muldenkipper/.test(ctx)) return 'Tombereau';
  if (/télescopique|teleskop|telehandler/.test(ctx)) return 'Télescopique';
  if (/concasseur|brecher|crusher/.test(ctx)) return 'Concasseur';
  if (/compacteur|walze|roller/.test(ctx)) return 'Compacteur';
  return null;
}
export function sanitizeFleet(input: unknown): FleetItem[] {
  if (!Array.isArray(input)) return [];
  const out: FleetItem[] = []; const seen = new Set<string>();
  for (const raw of input.slice(0, 40)) {
    const o = raw as any; const brand = String(o?.brand || '').trim().slice(0, 60);
    if (!brand) continue;
    const model = o.model ? String(o.model).trim().slice(0, 40) : null;
    const key = `${brand.toLowerCase()}|${(model || '').toLowerCase()}`;
    if (seen.has(key)) continue; seen.add(key);
    out.push({ brand, model, category: o.category ? String(o.category).slice(0, 60) : null,
      source_url: safeUrl(o.source_url), evidence: o.evidence ? String(o.evidence).slice(0, 300) : null,
      detected_at: o.detected_at || new Date().toISOString(),
      confidence: typeof o.confidence === 'number' ? Math.max(0, Math.min(1, o.confidence)) : null,
      status: ['shown_on_website', 'confirmed_owned', 'for_sale'].includes(o.status) ? o.status : 'shown_on_website' });
  }
  return out;
}
export function safeUrl(value: unknown): string | null {
  const s = String(value || '').trim();
  if (!/^https?:\/\/[^\s]{4,500}$/i.test(s)) return null;
  try { const u = new URL(s); return u.username || u.password ? null : u.toString(); } catch { return null; }
}
export function sanitizeGallery(input: unknown): GalleryImage[] {
  if (!Array.isArray(input)) return [];
  const out: GalleryImage[] = []; const seen = new Set<string>();
  for (const raw of input) {
    const o = typeof raw === 'string' ? { url: raw } : raw as any;
    const url = safeUrl(o?.url);
    if (!url || seen.has(url)) continue;
    if (/logo|favicon|icon|sprite|placeholder|stock|shutterstock|istock|getty/i.test(url)) continue;
    if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(url)) continue;
    seen.add(url); out.push({ url, source_url: safeUrl(o.source_url), alt: o.alt ? String(o.alt).slice(0, 160) : null });
    if (out.length >= 3) break;
  }
  return out;
}
export function extractGalleryFromHtml(html: string, baseUrl: string): GalleryImage[] {
  const imgs: GalleryImage[] = [];
  for (const m of html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)) {
    const tag = m[0];
    const alt = /alt=["']([^"']*)["']/i.exec(tag)?.[1] || '';
    let url: string; try { url = new URL(m[1], baseUrl).toString(); } catch { continue; }
    if (/logo|icon|favicon|sprite|partner|sponsor|badge/i.test(url + alt)) continue;
    const w = Number(/width=["']?(\d+)/i.exec(tag)?.[1] || 0);
    if (w && w < 200) continue;
    imgs.push({ url, source_url: baseUrl, alt: alt || null });
  }
  return sanitizeGallery(imgs);
}

/** Real machine photos for a Telegram offer alert (Karim, 22 Dec 2026:
 *  "add also the pictures of the offer everytime", plural — an album when
 *  the listing has several). og:image / twitter:image first (the listing's
 *  own chosen photo), then <img> photos, same-origin before CDN/other
 *  hosts. Logos, icons, sprites, avatars, placeholders and tracking pixels
 *  are skipped; nothing generic is ever invented. Cap 5 (Telegram album). */
export const MAX_OFFER_PHOTOS = 5;
const NON_MACHINE_IMAGE = /logo|favicon|icon|sprite|avatar|placeholder|tracking|pixel|badge|partner|sponsor|shutterstock|istock|getty|stock[-_]?photo|dummy|portrait|kontakt|contact[-_]?person|team[-_]?photo/i;
export function sanitizeImageUrls(input: unknown, max = MAX_OFFER_PHOTOS): string[] {
  const raw = Array.isArray(input) ? input : input ? [input] : [];
  const out: string[] = []; const seen = new Set<string>();
  for (const item of raw) {
    const url = safeUrl(typeof item === 'string' ? item : (item as any)?.url);
    if (!url || seen.has(url) || NON_MACHINE_IMAGE.test(url)) continue;
    if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(url)) continue;
    seen.add(url); out.push(url);
    if (out.length >= max) break;
  }
  return out;
}
export function extractMachineImages(html: string, baseUrl: string, max = MAX_OFFER_PHOTOS): string[] {
  let base: URL;
  try { base = new URL(baseUrl); } catch { return []; }
  const resolve = (raw: string): string | null => {
    try { return safeUrl(new URL(raw.replace(/&amp;/g, '&'), base).toString()); } catch { return null; }
  };
  const og: string[] = [];
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image(?::url)?|twitter:image)["'][^>]*>/gi)) {
    const content = /content=["']([^"']+)["']/i.exec(m[0])?.[1];
    const url = content ? resolve(content) : null;
    if (url && !NON_MACHINE_IMAGE.test(url)) og.push(url);
  }
  const sameOrigin: string[] = []; const other: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const alt = /alt=["']([^"']*)["']/i.exec(tag)?.[1] || '';
    // Lazyload sites (real case: Vetsch) put a data: placeholder in src
    // and the real photo in data-src — data-src must win.
    const srcset = /data-srcset=["']([^"']+)["']/i.exec(tag)?.[1] || /srcset=["']([^"']+)["']/i.exec(tag)?.[1];
    const src = /data-src=["']([^"']+)["']/i.exec(tag)?.[1]
      || /\ssrc=["']([^"']+)["']/i.exec(tag)?.[1]
      || srcset?.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean).pop();
    if (!src || src.startsWith('data:')) continue;
    const url = resolve(src);
    if (!url || NON_MACHINE_IMAGE.test(url + ' ' + alt + ' ' + tag)) continue;
    if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(url)) continue;
    const w = Number(/width=["']?(\d+)/i.exec(tag)?.[1] || 0);
    const h = Number(/height=["']?(\d+)/i.exec(tag)?.[1] || 0);
    if ((w && w < 200) || (h && h < 120)) continue; // icons / tracking pixels
    (new URL(url).origin === base.origin ? sameOrigin : other).push(url);
  }
  return sanitizeImageUrls([...og, ...sameOrigin, ...other], max);
}

// ---------- Decision makers ----------
export const ROLE_TERMS = ['Geschäftsführer', 'Geschäftsführerin', 'Directeur', 'Directrice', 'Werkstattleiter', 'Chef d’atelier', "Chef d'atelier", 'Fuhrparkleiter', 'Responsable du parc', 'Inhaber', 'Inhaberin', 'Propriétaire', 'Titulaire', 'Gérant', 'Gérante', 'Amministratore', 'Direttore', 'Titolare', 'CEO', 'Managing Director', 'Leiter Technik', 'Responsable technique'];
export function extractContactsFromText(text: string, sourceUrl: string): ContactPerson[] {
  const out: ContactPerson[] = []; const seen = new Set<string>();
  for (const role of ROLE_TERMS) {
    const re = new RegExp(`([A-ZÀ-Þ][a-zà-ÿ'’-]+(?:\\s+[A-ZÀ-Þ][a-zà-ÿ'’-]+){1,2})\\s*[,\\-–|:]?\\s*${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-–]?\\s*([A-ZÀ-Þ][a-zà-ÿ'’-]+(?:\\s+[A-ZÀ-Þ][a-zà-ÿ'’-]+){1,2})`, 'g');
    for (const m of text.matchAll(re)) {
      const name = (m[1] || m[2] || '').trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push({ name, role, email: null, phone: null, evidence_url: sourceUrl });
      if (out.length >= 8) return out;
    }
  }
  return out;
}
export function sanitizeContacts(input: unknown): ContactPerson[] {
  if (!Array.isArray(input)) return [];
  const out: ContactPerson[] = []; const seen = new Set<string>();
  for (const raw of input.slice(0, 12)) {
    const o = raw as any; const name = String(o?.name || '').trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    const email = String(o.email || '').trim().toLowerCase();
    out.push({ name, role: o.role ? String(o.role).slice(0, 80) : null,
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      phone: normalizeSwissPhone(o.phone), evidence_url: safeUrl(o.evidence_url) });
  }
  return out;
}

// ---------- Opportunities ----------
export const SALE_HINTS = ['maschinenverkauf', 'occasionen', 'maschinen-zu-verkaufen', 'verkauf', 'betriebsauflosung', 'betriebsauflösung', 'vente-de-machines', 'machines-occasion', 'occasions', 'renouvellement-du-parc', 'macchinari-usati', 'vendita-macchinari', 'auktion', 'enchères', 'encheres', 'liquidation'];
export function detectSignal(text: string): OpportunitySignal | null {
  const t = text.toLowerCase();
  if (/betriebsauflösung|liquidation|liquidazione|fermeture définitive/.test(t)) return 'liquidation';
  if (/auktion|enchère|enchere|asta\b/.test(t)) return 'auction';
  if (/maschinenverkauf|occasionen|zu verkaufen|vente de machines|machines d'occasion|macchinari usati in vendita|vendita macchinari|à vendre/.test(t)) return 'for_sale';
  if (/renouvellement du parc|fuhrpark erneuert|flottenerneuerung|rinnovo del parco/.test(t)) return 'fleet_renewal';
  if (/nouvelle pelle livrée|neuer bagger|livraison de|auslieferung/.test(t)) return 'new_delivery';
  return null;
}
export function opportunityKey(o: Pick<Opportunity, 'company_name' | 'machine' | 'source_url'>): string {
  return `${o.company_name.toLowerCase().trim()}|${o.machine.toLowerCase().trim()}|${o.source_url.toLowerCase().trim()}`;
}
/** A machine stamped VERKAUFT / VENDU / sold / reserved on the seller's own
 *  page is not an opportunity. Real case 20 Dec 2026: RUBAG's occasion
 *  flyer lists a Hitachi ZX35U marked "VERKAUFT / VENDU" and the radar
 *  surfaced it as a fresh seller. Markers are checked in a window around
 *  each mention of the machine, so a sold stamp on a neighbouring listing
 *  does not kill an unsold machine elsewhere on the page. */
export const SOLD_MARKERS = /verkauft|vendu|venduta|venduto|\bsold\b|reserviert|réservé|riservata|riservato/i;
export function machineMarkedSold(text: string, brand: string, model?: string | null): boolean {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = [brand, brand === 'Caterpillar' ? 'CAT' : null].filter(Boolean) as string[];
  // Brand and model are often separated on the page ("HITACHI Minibagger
  // Baujahr 2009 ZX35U"), so check brand mentions and model mentions too.
  const patterns = [
    ...names.map((n) => `\\b${esc(n)}\\b`),
    ...(model ? [`\\b${esc(model)}\\b`] : []),
  ];
  let seen = false;
  for (const pattern of patterns) {
    for (const m of text.matchAll(new RegExp(pattern, 'gi'))) {
      seen = true;
      const at = m.index || 0;
      // Mostly forward: stamps follow the specs ("ZX35U … VERKAUFT").
      // Only a short look-back, so the previous listing's stamp in a dense
      // flyer does not kill the next, unsold machine.
      const window = text.slice(Math.max(0, at - 15), at + 420);
      if (!SOLD_MARKERS.test(window)) return false; // one unsold mention is enough
    }
  }
  return seen; // mentioned, and every mention sits next to a sold stamp
}
/** Fleet items on a sale page that are not stamped sold/reserved. */
export function unsoldFleet(text: string, fleet: FleetItem[]): FleetItem[] {
  return fleet.filter((f) => !machineMarkedSold(text, f.brand, f.model));
}
/** Exact machine page behind a sale-index link, when the index links to it.
 *  Real case 22 Dec 2026: Vetsch Klosters' alert linked the general
 *  /verkauf-vermietung index, while the Actros 4148 has its own page
 *  (/verkauf/4-achs-lastwagen-mercedes-benz-actros-4148). Only same-origin
 *  anchors whose href or link text names the brand (and model, when known)
 *  count; anything else stays unknown and the caller keeps the index URL. */
export function findMachineDetailUrl(
  html: string, baseUrl: string, brand: string, model?: string | null,
): string | null {
  let base: URL;
  try { base = new URL(baseUrl); } catch { return null; }
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const brandKey = norm(brand === 'Caterpillar' ? 'caterpillar' : brand);
  const modelKey = model ? norm(model) : '';
  if (!brandKey) return null;
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u: URL;
    try { u = new URL(m[1], base); } catch { continue; }
    if (u.origin !== base.origin) continue;
    if (u.toString() === base.toString()) continue;
    const haystack = norm(`${decodeURIComponent(u.pathname)} ${m[2].replace(/<[^>]+>/g, ' ')}`);
    if (!haystack.includes(brandKey)) continue;
    if (modelKey && !haystack.includes(modelKey)) continue;
    return u.toString();
  }
  return null;
}
export function sanitizeOpportunity(input: any, now = new Date()): Opportunity | null {
  const machine = String(input?.machine || '').trim().slice(0, 160);
  const source = safeUrl(input?.source_url);
  const company = String(input?.company_name || '').trim().slice(0, 160);
  if (!machine || !source || !company) return null;
  // Never store a machine the seller already stamped sold/reserved.
  if (SOLD_MARKERS.test(`${machine} ${String(input?.evidence || '')}`)) return null;
  const signals: OpportunitySignal[] = ['for_sale', 'liquidation', 'auction', 'fleet_renewal', 'new_delivery'];
  const imageUrls = sanitizeImageUrls([
    ...(Array.isArray(input.image_urls) ? input.image_urls : []),
    ...(input.image_url ? [input.image_url] : []),
  ]);
  return { id: String(input.id || ''), company_id: input.company_id || null, company_name: company,
    canton: input.canton ? String(input.canton).toUpperCase().slice(0, 2) : null, machine,
    signal: signals.includes(input.signal) ? input.signal : 'for_sale', source_url: source,
    published_at: input.published_at || null, detected_at: input.detected_at || now.toISOString(),
    price_chf: Number.isFinite(Number(input.price_chf)) && Number(input.price_chf) > 0 ? Number(input.price_chf) : null,
    price_raw: input.price_raw ? String(input.price_raw).slice(0, 80) : null,
    status: ['new', 'seen', 'contacted', 'dismissed', 'closed'].includes(input.status) ? input.status : 'new',
    evidence: input.evidence ? String(input.evidence).slice(0, 400) : null,
    image_url: imageUrls[0] || null, image_urls: imageUrls };
}

// ---------- Score ----------
export interface ScoreBreakdown { score: number; reasons: Array<{ label: string; points: number }>; }
export function prospectScore(company: Company, opportunities: Opportunity[] = [], now = new Date()): ScoreBreakdown {
  const reasons: ScoreBreakdown['reasons'] = [];
  const add = (label: string, points: number) => { if (points) reasons.push({ label, points }); };
  const fleet = company.fleet || [];
  add('Parc machines détecté', Math.min(30, fleet.length * 6));
  if (fleet.some((f) => f.model)) add('Modèles précis connus', 10);
  const mine = opportunities.filter((o) => o.company_id === company.id || o.company_name.toLowerCase() === company.name.toLowerCase());
  const fresh = mine.filter((o) => now.getTime() - new Date(o.detected_at).getTime() < 30 * 86400e3 && o.status !== 'dismissed' && o.status !== 'closed');
  add('Signal de vente récent', Math.min(30, fresh.length * 15));
  if (normalizeSwissPhone(company.phone)) add('Téléphone public', 10);
  if (company.email && company.verified_email !== false) add('E-mail vérifié', 10);
  if ((company.contacts || []).length) add('Décideur identifié', 10);
  if (company.unsubscribed) add('Refus (STOP)', -100);
  const lastCall = (company.call_logs || [])[0];
  if (lastCall?.outcome === 'machine_available') add('Machine annoncée disponible', 20);
  if (lastCall?.outcome === 'not_interested') add('Pas intéressé (appel)', -30);
  const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
  return { score, reasons };
}

// ---------- Calculator / market ----------
export function profitCalculation(input: { purchase_chf: number; transport_chf?: number; repairs_chf?: number; export_chf?: number; resale_chf: number }): ProfitCalculation {
  const n = (v?: number) => Math.max(0, Number(v) || 0);
  const purchase = n(input.purchase_chf), transport = n(input.transport_chf), repairs = n(input.repairs_chf), exp = n(input.export_chf), resale = n(input.resale_chf);
  const cost = purchase + transport + repairs + exp;
  const net = resale - cost;
  return { purchase_chf: purchase, transport_chf: transport, repairs_chf: repairs, export_chf: exp, resale_chf: resale,
    net_profit_chf: net, margin_percent: cost > 0 ? Math.round((net / cost) * 1000) / 10 : null, updated_at: new Date().toISOString() };
}
export function marketComparison(listings: MarketListing[], brand: string, model?: string | null) {
  const similar = listings.filter((l) => l.brand.toLowerCase() === brand.toLowerCase() &&
    (!model || l.model.toLowerCase().includes(model.toLowerCase()) || model.toLowerCase().includes(l.model.toLowerCase())));
  const prices = similar.map((l) => l.asking_price_chf).filter((p) => p > 0).sort((a, b) => a - b);
  if (!prices.length) return { count: 0, median_chf: null, low_chf: null, high_chf: null, listings: [] as MarketListing[] };
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[mid] : Math.round((prices[mid - 1] + prices[mid]) / 2);
  return { count: prices.length, median_chf: median, low_chf: prices[0], high_chf: prices[prices.length - 1], listings: similar };
}
export function validCoordinates(lat: unknown, lng: unknown): { latitude: number; longitude: number } | null {
  const la = Number(lat), lo = Number(lng);
  // Switzerland bounding box — reject anything outside rather than plot wrong.
  if (!Number.isFinite(la) || !Number.isFinite(lo) || la < 45.8 || la > 47.9 || lo < 5.9 || lo > 10.6) return null;
  return { latitude: la, longitude: lo };
}
export function dueCallbacks(companies: Company[], now = new Date()) {
  return companies.flatMap((c) => (c.call_logs || [])
    .filter((l) => l.callback_at && new Date(l.callback_at).getTime() <= now.getTime() + 86400e3)
    .map((l) => ({ company: c, log: l })))
    .sort((a, b) => String(a.log.callback_at).localeCompare(String(b.log.callback_at)));
}
