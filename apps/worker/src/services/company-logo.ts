// Company logo extraction from a firm's own website HTML.
//
// Used by every scraping path (internal discovery, the Monty agent API
// evidence gate, and the backfill for companies already in Targets) so a
// fetched company carries its real logo, not a guessed image. Pure string
// work, no network: callers fetch the page with the SSRF-safe fetcher in
// company-discovery.service.ts and hand the HTML here.
//
// Preference order, highest score wins:
//   1. JSON-LD "logo" and <img> tags that say logo/brand in alt/class/id/src
//   2. apple-touch-icon / large favicons declared in <link rel="icon">
//   3. og:image only when its URL itself says "logo" (otherwise it is
//      usually a hero photo, and showing a building as a "logo" is worse
//      than showing initials)
// Social/partner/payment badges and tracking pixels are rejected outright.

const REJECT_HINTS = [
  'facebook', 'instagram', 'linkedin', 'twitter', 'youtube', 'tiktok',
  'whatsapp', 'partner', 'sponsor', 'payment', 'visa', 'mastercard',
  'paypal', 'twint', 'flag', 'canton', 'spacer', 'pixel', 'tracking',
  'loader', 'spinner', 'placeholder', 'avatar', 'badge',
  // Platform/directory marks are not the company's logo: Wix's default
  // favicon (pfavico) and Swiss directory logos (local.ch/search.ch)
  // showed up as "logos" for GAMMA AG Bau and Vaud Détartrage, 19 Dec 2026.
  'pfavico', 'local.ch', 'search.ch',
];

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i'
  ).exec(tag);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? decodeEntities(raw.trim()) : null;
}

/**
 * Validate/normalise a logo URL. Relative URLs resolve against `baseUrl`
 * when given. Only http(s), no embedded credentials, no data:/script URLs,
 * capped length — a logo field must never become an injection vector in
 * the dashboard <img src>.
 */
export function normalizeLogoUrl(
  value?: string | null,
  baseUrl?: string | null
): string | null {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2048) return null;
  if (/^(data|javascript|blob|file):/i.test(raw)) return null;
  try {
    const url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    if (/\.(css|js|html?|php|json)(\?|#|$)/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

interface LogoCandidate {
  url: string;
  score: number;
}

function pushCandidate(
  list: LogoCandidate[],
  raw: string | null,
  baseUrl: string,
  score: number,
  haystack: string
): void {
  if (!raw) return;
  const lower = `${haystack} ${raw}`.toLowerCase();
  if (REJECT_HINTS.some((hint) => lower.includes(hint))) return;
  const url = normalizeLogoUrl(raw, baseUrl);
  if (url) list.push({ url, score });
}

/** Best logo URL declared in `html` (page at `baseUrl`), or null. */
export function extractLogoUrl(html: string, baseUrl: string): string | null {
  if (!html || !baseUrl) return null;
  const candidates: LogoCandidate[] = [];

  // JSON-LD structured data: "logo": "https://…" or "logo": {"url": "…"}
  const jsonLdLogo = /"logo"\s*:\s*(?:"([^"]+)"|\{[^}]*?"url"\s*:\s*"([^"]+)")/gi;
  let match: RegExpExecArray | null;
  while ((match = jsonLdLogo.exec(html))) {
    pushCandidate(candidates, match[1] || match[2], baseUrl, 95, 'logo');
  }

  // <img> tags that identify themselves as the logo/brand.
  const headerEnd = html.toLowerCase().indexOf('</header>');
  const imgPattern = /<img\b[^>]*>/gi;
  while ((match = imgPattern.exec(html))) {
    const tag = match[0];
    const src =
      attr(tag, 'src') ||
      attr(tag, 'data-src') ||
      attr(tag, 'data-lazy-src') ||
      (attr(tag, 'srcset') || '').split(',')[0]?.trim().split(/\s+/)[0] ||
      null;
    if (!src) continue;
    const identity = [
      attr(tag, 'alt'),
      attr(tag, 'class'),
      attr(tag, 'id'),
      attr(tag, 'title'),
      src,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const width = Number(attr(tag, 'width') || 0);
    const height = Number(attr(tag, 'height') || 0);
    if ((width && width <= 2) || (height && height <= 2)) continue;
    let score = 0;
    if (identity.includes('logo')) score = 100;
    else if (/\bbrand\b|site-?identity|custom-logo/.test(identity)) score = 90;
    else if (headerEnd > 0 && match.index < headerEnd) score = 45;
    else continue;
    // Prefer raster/vector files a browser can actually render enlarged.
    if (/\.(png|svg|webp|jpe?g|avif)(\?|#|$)/i.test(src)) score += 5;
    pushCandidate(candidates, src, baseUrl, score, identity);
  }

  // Declared icons: apple-touch-icon is usually the real logo mark at
  // 180x180; favicons count by declared size.
  const linkPattern = /<link\b[^>]*>/gi;
  while ((match = linkPattern.exec(html))) {
    const tag = match[0];
    const rel = (attr(tag, 'rel') || '').toLowerCase();
    const href = attr(tag, 'href');
    if (!href) continue;
    if (rel.includes('apple-touch-icon')) {
      pushCandidate(candidates, href, baseUrl, 80, rel);
    } else if (/\bicon\b/.test(rel)) {
      const sizes = attr(tag, 'sizes') || '';
      const size = Math.max(
        0,
        ...Array.from(sizes.matchAll(/(\d+)x(\d+)/gi)).map((s) => Number(s[1]))
      );
      pushCandidate(candidates, href, baseUrl, 50 + Math.min(25, size / 8), rel);
    } else if (
      (rel.includes('image_src') || rel === 'preload') &&
      /logo/i.test(href)
    ) {
      pushCandidate(candidates, href, baseUrl, 85, rel);
    }
  }

  // og:image / twitter:image only when the URL itself says "logo".
  const metaPattern = /<meta\b[^>]*>/gi;
  while ((match = metaPattern.exec(html))) {
    const tag = match[0];
    const key = (attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
    if (key !== 'og:image' && key !== 'twitter:image') continue;
    const content = attr(tag, 'content');
    if (content && /logo/i.test(content)) {
      pushCandidate(candidates, content, baseUrl, 85, key);
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com',
  'yahoo.com', 'yahoo.fr', 'icloud.com', 'me.com', 'gmx.ch', 'gmx.net',
  'bluewin.ch', 'sunrise.ch', 'proton.me', 'protonmail.com',
]);

/**
 * The website to scrape a company's logo from: its stored website, else
 * its domain, else its business-email domain (never a generic mailbox
 * provider — gmail.com's logo is not the company's).
 */
const DIRECTORY_HOSTS = ['local.ch', 'search.ch', 'yellow.local.ch'];

function isDirectoryHost(host: string): boolean {
  return DIRECTORY_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
}

export function logoSourceWebsite(company: {
  website?: string | null;
  domain?: string | null;
  email?: string | null;
}): string | null {
  const website = String(company.website || '').trim();
  if (website) {
    const withScheme = /^https?:\/\//i.test(website) ? website : `https://${website}`;
    // A directory listing (local.ch…) is not the company's own site:
    // scraping it yields the directory's logo. Fall through to the
    // business-email domain, which is the firm's real site.
    let host = '';
    try { host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
    if (host && !isDirectoryHost(host) && normalizeLogoUrl(withScheme)) return withScheme;
  }
  const domain = String(company.domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0];
  if (domain && domain.includes('.') && !GENERIC_EMAIL_DOMAINS.has(domain) && !isDirectoryHost(domain)) {
    return `https://${domain}`;
  }
  const emailDomain = String(company.email || '').trim().toLowerCase().split('@')[1];
  if (emailDomain && emailDomain.includes('.') && !GENERIC_EMAIL_DOMAINS.has(emailDomain)) {
    return `https://${emailDomain}`;
  }
  return null;
}
