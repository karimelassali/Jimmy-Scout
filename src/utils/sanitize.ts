/**
 * Display-side safety net for subjects stored before the server-side
 * placeholder guards existed (E2E issue 1, 2 Dec 2026): a reply subject of
 * "Re: Reprise de matériel — {{company_name}}" must never render literally
 * in Dossiers. The server now resolves/strips these at storage time, but
 * rows already stored keep the token — so the UI cleans it on render too.
 * Pure function, no worker imports (the worker smtp.service pulls in
 * nodemailer and cannot be imported by the browser bundle).
 */
export function sanitizeDisplaySubject(
  subject: string | null | undefined,
  companyName?: string | null
): string {
  const raw = (subject || '').trim();
  if (!raw || !raw.includes('{{')) return raw;
  const name = (companyName || '').trim();
  const resolved = name
    ? raw.replace(/\{\{\s*company_name\s*\}\}/gi, name)
    : raw;
  return resolved
    .replace(/\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/\s+[—–-]\s*$/, '')
    .trim();
}

/**
 * True when a lead summary is the AI-unavailable fallback — the generic
 * "analyse IA temporairement indisponible" line, or the personalized
 * "Réponse de <vendeur> — analyse IA indisponible" variant the inbound
 * flow stores. Used to show the "Réanalyser" button in Dossiers.
 */
export function isAiUnavailableSummary(summary?: string | null): boolean {
  if (!summary) return false;
  return /analyse IA (temporairement )?indisponible/i.test(summary);
}
