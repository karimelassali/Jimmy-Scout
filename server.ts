import express from 'express';
import net from 'net';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  isSwissBusinessHours,
  getLanguageForCanton,
  resolveCompanyLanguage,
} from './apps/worker/src/scheduler.ts';
import { generateDeTemplate } from './apps/worker/src/templates/de.template.ts';
import { generateFrTemplate } from './apps/worker/src/templates/fr.template.ts';
import { generateItTemplate } from './apps/worker/src/templates/it.template.ts';
import { smtpService, stripUnreplacedPlaceholders, resolveSubjectPlaceholders } from './apps/worker/src/services/smtp.service.ts';
import { imapService } from './apps/worker/src/services/imap.service.ts';
import { telegramService } from './apps/worker/src/services/telegram.service.ts';
import {
  geminiService,
  resolveChatFallbackNavigate,
  AI_UNAVAILABLE_SUMMARY,
  personalizeUnavailableSummary,
} from './apps/worker/src/services/gemini.service.ts';
import { supabaseDataService } from './apps/worker/src/services/supabase.service.ts';
import { inboundService } from './apps/worker/src/services/inbound.service.ts';
import { outboundScheduler } from './apps/worker/src/services/outbound-scheduler.service.ts';
import {
  backfillMissingCompanyLogos,
  companyDiscoveryService,
  maybeBackfillMissingCompanyLogos,
  verifyCompanyWithZefix,
  verifyEmailOnPage,
} from './apps/worker/src/services/company-discovery.service.ts';
import { normalizeLogoUrl } from './apps/worker/src/services/company-logo.ts';
import {
  AgentCandidate,
  AgentSnapshot,
  IdempotencyStore,
  MAX_CHECK_CANDIDATES,
  MAX_SUBMIT_CANDIDATES,
  agentAuthStatus,
  buildBriefing,
  checkCandidates,
  submitCandidates,
  submitWithIdempotency,
} from './apps/worker/src/services/agent-api.service.ts';
import {
  searchZefixCompanies,
  ZefixSearchError,
} from './apps/worker/src/services/zefix.service.ts';
import { agentOrchestrator } from './apps/worker/src/services/agent-orchestrator.service.ts';
import {
  dealIntelligenceService,
  summarizeOfferPrices,
} from './apps/worker/src/services/deal-intelligence.service.ts';
import { webPushService } from './apps/worker/src/services/web-push.service.ts';
import { normalizeCantonCode } from './packages/types/src/swiss.ts';
import { normalizeSwissPhone, parseOpeningHours, profitCalculation, sanitizeContacts, sanitizeFleet, sanitizeGallery, sanitizeOpportunity, validCoordinates } from './packages/types/src/enrichment.ts';
import { backfillCompanyEnrichment, maybeBackfillCompanyEnrichment, sendDueCallbackReminders } from './apps/worker/src/services/company-enrichment.service.ts';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: true });

// If SMTP_PASS is unset, fall back only to IMAP_PASS from environment (never hardcode secrets)
if (!process.env.SMTP_PASS && process.env.IMAP_PASS) {
  process.env.SMTP_PASS = process.env.IMAP_PASS;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();
const PORT = Number(process.env.PORT) || 3000;
const safePreview = process.env.JIMISCOUT_SAFE_PREVIEW === 'true';

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// ----------------------------------------------------
// SECURITY: Rate Limiter, Auth & Webhook Verification
// ----------------------------------------------------
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      'local';
    const key = `${ip}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({
        error: 'Trop de demandes. Attendez avant de réessayer.',
        retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
      });
    }
    bucket.count += 1;
    return next();
  };
}

function getConfiguredAdminToken(): string {
  return (process.env.JIMISCOUT_ADMIN_TOKEN || process.env.ADMIN_API_TOKEN || '').trim();
}
/** Optional named admin tokens: JIMISCOUT_ADMIN_TOKENS="karim:token1,mimo:token2".
    Purely additive — the shared token keeps working, nobody is locked out. */
export function parseNamedAdminTokens(raw = process.env.JIMISCOUT_ADMIN_TOKENS || ''): Array<{name:string;token:string}> {
  return raw.split(',').map(part=>{const i=part.indexOf(':');return i>0?{name:part.slice(0,i).trim().toLowerCase(),token:part.slice(i+1).trim()}:null;})
    .filter((x):x is {name:string;token:string}=>Boolean(x?.name&&x.token));
}
export function adminActorForToken(provided: string): string | null {
  if (!provided) return null;
  if (getConfiguredAdminToken() && safeTimingEqual(provided, getConfiguredAdminToken())) return 'admin';
  for (const entry of parseNamedAdminTokens()) if (safeTimingEqual(provided, entry.token)) return entry.name;
  return null;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isHttpsRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

// Production is NODE_ENV=production (what `npm run start` sets) or any
// Railway/Vercel environment. In production the
// admin API must never silently allow requests just because no token was
// configured — that was the old behaviour and it left every /api/* route
// open on the public Railway URL. In local dev (no production marker) the
// old permissive behaviour is kept so the dashboard works without a token.
function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(
      process.env.RAILWAY_ENVIRONMENT ||
        process.env.RAILWAY_PROJECT_ID ||
        process.env.VERCEL
    )
  );
}

function computeSessionCookieValue(token: string): string {
  return crypto.createHmac('sha256', token).update('jimiscout-owner-session-v1').digest('hex');
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const rawVal = pair.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(rawVal);
      } catch {
        out[k] = rawVal;
      }
    }
  }
  return out;
}

function isRequestAuthenticated(req: express.Request): boolean {
  const adminToken = getConfiguredAdminToken();
  if (!adminToken) {
    // When JIMISCOUT_ADMIN_TOKEN is not set in local dev, allow requests
    // while reporting authRequired: false. In production, refuse: a missing
    // token is a misconfiguration, not an open door.
    return !isProductionRuntime();
  }

  const headerToken =
    (req.headers['x-admin-token'] as string)?.trim() ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');

  if (headerToken && adminActorForToken(headerToken)) return true;
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.jimiscout_session) {
    for (const token of [adminToken, ...parseNamedAdminTokens().map(e=>e.token)]) {
      if (token && safeTimingEqual(cookies.jimiscout_session, computeSessionCookieValue(token))) return true;
    }
  }

  return false;
}

function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (isRequestAuthenticated(req)) {
    return next();
  }
  return res.status(401).json({
    error: 'Accès refusé : une session valide est obligatoire.',
    authRequired: true,
  });
}

// Replay cache for webhook signatures
const processedWebhookNonces = new Map<string, number>();

function verifyWebhookAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  // Allow if already authenticated as admin
  if (getConfiguredAdminToken() && isRequestAuthenticated(req)) {
    return next();
  }

  const webhookSecret = (process.env.WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) {
    // If no WEBHOOK_SECRET configured, fall back to admin auth check
    return requireAdminAuth(req, res, next);
  }

  // Check timestamp replay protection if provided
  const timestampHeader = (req.headers['x-webhook-timestamp'] as string)?.trim();
  if (timestampHeader) {
    const ts = Number(timestampHeader);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
      return res.status(401).json({ error: 'La date du webhook est invalide ou expirée.' });
    }
  }

  const providedSecret =
    (req.headers['x-webhook-secret'] as string)?.trim() ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');

  if (providedSecret && safeTimingEqual(providedSecret, webhookSecret)) {
    return next();
  }

  const signature = (req.headers['x-webhook-signature'] as string)?.trim();
  if (signature) {
    const payloadString = JSON.stringify(req.body || {});
    const base = timestampHeader ? `${timestampHeader}.${payloadString}` : payloadString;
    const expectedSig = crypto
      .createHmac('sha256', webhookSecret)
      .update(base)
      .digest('hex');

    if (
      safeTimingEqual(signature, expectedSig) ||
      safeTimingEqual(signature, `sha256=${expectedSig}`)
    ) {
      const nonceKey = `${timestampHeader || 'no-ts'}:${expectedSig}`;
      if (processedWebhookNonces.has(nonceKey)) {
        return res.status(409).json({ error: 'Webhook déjà reçu.' });
      }
      processedWebhookNonces.set(nonceKey, Date.now());
      return next();
    }
  }

  return res.status(401).json({
    error: 'Webhook refusé : signature valide obligatoire.',
  });
}

// CSV Formula Injection Protection (neutralize =, +, -, @, \t, \r at start of cell)
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// RFC-4180 compliant CSV parser supporting quoted fields and commas/semicolons
export function parseCsvContent(csvText: string): Array<Record<string, string>> {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  const splitRow = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().trim());
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitRow(lines[i]);
    if (values.every((v) => !v)) continue;
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] ?? '';
    });
    rows.push(row);
  }
  return rows;
}

// ----------------------------------------------------
// AUTHENTICATION ENDPOINTS
// ----------------------------------------------------
app.get('/api/auth/session', (req, res) => {
  const adminToken = getConfiguredAdminToken();
  res.json({
    // In production auth is required even when no token is configured —
    // in that case it can never succeed until the token is set, and the
    // frontend must show the login screen, not pretend no login is needed
    // while every data request comes back 401.
    authRequired: Boolean(adminToken) || isProductionRuntime(),
    authenticated: isRequestAuthenticated(req),
  });
});

app.post('/api/auth/login', rateLimit(10, 60_000), (req, res) => {
  const adminToken = getConfiguredAdminToken();
  if (!adminToken) {
    // In production, "login succeeded with no token configured" would hand
    // out a session cookie to anyone. Refuse instead and say what is missing.
    if (isProductionRuntime()) {
      return res.status(503).json({
        success: false,
        authenticated: false,
        authRequired: true,
        error: 'Accès non configuré : définissez JIMISCOUT_ADMIN_TOKEN sur le serveur.',
      });
    }
    return res.json({ success: true, authenticated: true, authRequired: false });
  }

  const provided = String(req.body?.token || req.body?.password || '').trim();
  if (!provided || !adminActorForToken(provided)) {
    return res.status(401).json({ success: false, error: 'Code d’accès incorrect.' });
  }

  const cookieVal = computeSessionCookieValue(provided);
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `jimiscout_session=${cookieVal}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=${60 * 60 * 24 * 30}`
  );
  return res.json({ success: true, authenticated: true, actor: adminActorForToken(provided) });
});

app.post('/api/auth/logout', (req, res) => {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `jimiscout_session=; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=0`
  );
  res.json({ success: true });
});

// ----------------------------------------------------
// PUBLIC / SEMI-PUBLIC HEALTH ENDPOINT
// ----------------------------------------------------
app.get('/api/health', async (_req, res) => {
  try {
    const [settings, leads, companies, logs, todaySent, schemaCheck, schedulerStatus, discoveryStatus] =
      await Promise.all([
        supabaseDataService.getSettings(),
        supabaseDataService.getLeads(),
        supabaseDataService.getCompanies(),
        supabaseDataService.getOutboundLogs(),
        supabaseDataService.getTodaySentCount(),
        supabaseDataService.checkSqlSchema(),
        outboundScheduler.getStatus(),
        companyDiscoveryService.getStatus(),
      ]);

    res.json({
      status: 'ok',
      app: 'JimiScout BTP',
      swiss_time: new Date().toISOString(),
      is_swiss_business_hours: isSwissBusinessHours(),
      agent_active: settings.is_active,
      today_sent: todaySent,
      daily_limit: settings.daily_limit,
      leads_count: leads.length,
      companies_count: companies.length,
      companies_with_logo_count: companies.filter((c) => c.logo_url).length,
      companies_with_phone_count: companies.filter((c) => c.phone).length,
      companies_with_fleet_count: companies.filter((c) => (c.fleet||[]).length).length,
      companies_with_hours_count: companies.filter((c) => c.opening_hours).length,
      logs_count: logs.length,
      sql_ready: schemaCheck.sqlReady,
      storage_mode: supabaseDataService.getStorageMode(),
      scheduler: schedulerStatus,
      discovery: discoveryStatus,
      inbox: imapService.getStatus(),
      browser_push_configured: webPushService.isConfigured(),
      integrations: {
        supabase_configured: Boolean(
          process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
        ),
        gemini_configured: Boolean(process.env.GEMINI_API_KEY),
        google_places_configured: Boolean(process.env.GOOGLE_PLACES_API_KEY),
        foursquare_configured: Boolean(process.env.FOURSQUARE_API_KEY),
        openstreetmap_configured: Boolean(process.env.OSM_OVERPASS_URL),
        zefix_configured: Boolean(process.env.ZEFIX_USERNAME && process.env.ZEFIX_PASSWORD),
        telegram_configured: Boolean(
          process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CLIENT_CHAT_ID
        ),
        smtp_configured: Boolean(
          process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
        ),
        imap_configured: Boolean(
          process.env.IMAP_HOST && process.env.IMAP_USER && process.env.IMAP_PASS
        ),
      },
    });
  } catch (err: any) {
    res.status(500).json({ status: 'error', error: err?.message });
  }
});

// Protect all sensitive /api/* routes below (except /api/webhooks/imap which uses verifyWebhookAuth).
// Audit (Dec 2026): every /api/* route registered after this point goes
// through requireAdminAuth, including /api/simulate-inbound, /api/jimmy/chat,
// /api/push/subscribe, /api/worker/step, /api/discovery/step and
// /api/zefix/search. The only exemptions are /api/health (public status
// only — counts and booleans, no lead/company content, no credentials;
// the frontend and the Railway healthcheck use it), /api/auth/*, and
// /api/webhooks/imap (HMAC/secret auth, falling back to admin auth when
// no WEBHOOK_SECRET is set). The dashboard HTML itself is public; all
// data behind it requires a session once a token is configured.
app.use('/api', (req, res, next) => {
  if (safePreview && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return res.status(409).json({
      status: 'preview_only',
      message: 'Cet aperçu local est en lecture seule. Les actions réelles fonctionnent sur Railway.',
    });
  }
  return next();
});

app.use('/api', (req, res, next) => {
  if (
    req.path === '/health' ||
    req.path.startsWith('/auth/') ||
    req.path === '/webhooks/imap' ||
    // Agent API routes carry their own scoped-token auth (requireAgentAuth);
    // the agent token is never accepted by admin routes.
    req.path.startsWith('/agent/') ||
    req.path === '/seller-portal'
  ) {
    return next();
  }
  return requireAdminAuth(req, res, next);
});

// 2. SQL Migration DDL Helper
app.get('/api/sql-migration', (_req, res) => {
  try {
    const initPath = path.resolve(
      __dirname,
      'supabase/migrations/20261030000000_init_schema.sql'
    );
    const repairPath = path.resolve(
      __dirname,
      'supabase/migrations/20261102000000_audit_repairs_and_crm.sql'
    );
    const discoveryPath = path.resolve(
      __dirname,
      'supabase/migrations/20261102010000_company_discovery.sql'
    );
    const logoPath = path.resolve(
      __dirname,
      'supabase/migrations/20261219000000_company_logo.sql'
    );
    const sqlParts: string[] = [];
    if (fs.existsSync(initPath)) sqlParts.push(fs.readFileSync(initPath, 'utf-8'));
    if (fs.existsSync(repairPath)) sqlParts.push(fs.readFileSync(repairPath, 'utf-8'));
    if (fs.existsSync(discoveryPath)) sqlParts.push(fs.readFileSync(discoveryPath, 'utf-8'));
    if (fs.existsSync(logoPath)) sqlParts.push(fs.readFileSync(logoPath, 'utf-8'));
    const geminiPath = path.resolve(__dirname, 'supabase/migrations/20261220000000_gemini_upgrades.sql');
    if (fs.existsSync(geminiPath)) sqlParts.push(fs.readFileSync(geminiPath, 'utf-8'));
    res.json({ sql: sqlParts.join('\n\n') });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to read SQL migration files' });
  }
});

// Reconcile fallback store to Supabase SQL explicitly
app.post('/api/admin/reconcile-sql', async (_req, res) => {
  try {
    const report = await supabaseDataService.reconcileFallbackToSql();
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'SQL reconciliation failed' });
  }
});

app.get('/api/audit-logs', async (_req, res) => {
  try {
    const logs = await supabaseDataService.getAuditLogs();
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 3. Settings (Master toggle, cantons, limit, tone, hooks)
app.get('/api/settings', async (_req, res) => {
  try {
    const settings = await supabaseDataService.getSettings();
    res.json(settings);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.patch('/api/settings', async (req, res) => {
  try {
    const allowed: Record<string, unknown> = {};
    const body = req.body || {};

    if (typeof body.is_active === 'boolean') allowed.is_active = body.is_active;
    if (typeof body.discovery_active === 'boolean') allowed.discovery_active = body.discovery_active;
    if (typeof body.agent_discovery_active === 'boolean') allowed.agent_discovery_active = body.agent_discovery_active;
    if (typeof body.internal_discovery_active === 'boolean') allowed.internal_discovery_active = body.internal_discovery_active;
    if (typeof body.outreach_active === 'boolean') allowed.outreach_active = body.outreach_active;
    if (typeof body.discovery_daily_limit === 'number' && Number.isFinite(body.discovery_daily_limit)) {
      allowed.discovery_daily_limit = Math.max(1, Math.min(200, Math.round(body.discovery_daily_limit)));
    }
    if (typeof body.discovery_interval_minutes === 'number' && Number.isFinite(body.discovery_interval_minutes)) {
      allowed.discovery_interval_minutes = Math.max(30, Math.min(1440, Math.round(body.discovery_interval_minutes)));
    }
    if (Array.isArray(body.discovery_keywords)) {
      allowed.discovery_keywords = body.discovery_keywords
        .map((value: unknown) => String(value).trim())
        .filter(Boolean)
        .slice(0, 20);
    }
    if (typeof body.daily_limit === 'number' && Number.isFinite(body.daily_limit)) {
      allowed.daily_limit = Math.max(1, Math.min(200, Math.round(body.daily_limit)));
    }
    if (Array.isArray(body.selected_cantons)) {
      allowed.selected_cantons = body.selected_cantons
        .map((c: unknown) => normalizeCantonCode(String(c)))
        .filter((c: string) => c !== 'CH');
    }
    if (
      body.tone === 'swiss_formal' ||
      body.tone === 'approachable_trade' ||
      body.tone === 'fast_cash'
    ) {
      allowed.tone = body.tone;
    }
    // `hooks` is a PersonaHooks object { cash_settlement, transport_covered,
    // as_is } — that is what the client sends. The old array-of-strings form
    // is still accepted for back-compat and mapped onto the same keys.
    // (12 Nov 2026: the handler only accepted the array form, so every
    // hooks toggle PATCH was silently dropped and the response carried the
    // stale value back, flipping the switch to its old state.)
    if (body.hooks && typeof body.hooks === 'object' && !Array.isArray(body.hooks)) {
      const current = await supabaseDataService.getSettings();
      const merged = { ...current.hooks };
      for (const key of ['cash_settlement', 'transport_covered', 'as_is'] as const) {
        if (typeof body.hooks[key] === 'boolean') merged[key] = body.hooks[key];
      }
      allowed.hooks = merged;
    } else if (Array.isArray(body.hooks)) {
      const known = ['cash_settlement', 'transport_covered', 'as_is'] as const;
      const hooks: Record<string, boolean> = {};
      for (const key of known) hooks[key] = body.hooks.includes(key);
      allowed.hooks = hooks;
    }
    if (typeof body.equipment_focus === 'string') {
      allowed.equipment_focus = body.equipment_focus.trim();
    }
    if (typeof body.sender_name === 'string') {
      allowed.sender_name = body.sender_name.trim();
    }
    if (typeof body.sender_email === 'string') {
      allowed.sender_email = body.sender_email.trim();
    }
    if (typeof body.sender_phone === 'string') {
      allowed.sender_phone = body.sender_phone.trim();
    }
    const validMode = (value: unknown) => value === 'off' || value === 'approval' || value === 'auto';
    if (body.feature_controls && typeof body.feature_controls === 'object') {
      const current = await supabaseDataService.getSettings();
      const next = { ...current.feature_controls };
      for (const key of Object.keys(next) as Array<keyof typeof next>) {
        if (validMode(body.feature_controls[key])) next[key] = body.feature_controls[key];
      }
      allowed.feature_controls = next;
    }
    if (Number.isFinite(body.follow_up_first_business_days)) {
      allowed.follow_up_first_business_days = Number(body.follow_up_first_business_days);
    }
    if (Number.isFinite(body.follow_up_final_business_days)) {
      allowed.follow_up_final_business_days = Number(body.follow_up_final_business_days);
    }
    if (Number.isFinite(body.daily_briefing_hour)) {
      allowed.daily_briefing_hour = Number(body.daily_briefing_hour);
    }

    const updated = await supabaseDataService.updateSettings(allowed);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 4. Leads (CRM Deals & Follow-up Workflow)
app.get('/api/leads', async (_req, res) => {
  try {
    const leads = await supabaseDataService.getLeads();
    res.json(leads);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// Converted CHF total with the original currencies alongside it, so the Home
// screen can label the mix ("dont 1 offre en EUR convertie…") instead of
// showing one bare CHF figure (QA issue 23). The per-machine original
// currency/amount already travel on each lead's machinery_detected entries.
app.get('/api/leads/offers-summary', async (_req, res) => {
  try {
    const leads = await supabaseDataService.getLeads();
    res.json(summarizeOfferPrices(leads));
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.post('/api/leads/:id/intelligence/refresh', async (req, res) => {
  try {
    const lead = (await supabaseDataService.getLeads(true)).find((item) => item.id === req.params.id);
    if (!lead) return res.status(404).json({ error: 'Dossier introuvable.' });
    const enriched = await dealIntelligenceService.enrichLead(lead);
    await supabaseDataService.updateLead(lead.id, enriched);
    res.json(enriched);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Analyse impossible.' });
  }
});

// Re-run Gemini triage on ONE lead whose analysis fell back to the
// "analyse IA temporairement indisponible" summary (leads enriched before
// the Gemini model-chain fix, Nov 2026). The intelligence/refresh route
// above only re-runs deal enrichment — it never touches ai_summary, so a
// stuck lead could never recover. Sends no email and schedules nothing.
// When Gemini is still unavailable the stored analysis is left untouched
// and the call answers 503, so the UI can say so instead of silently
// overwriting a real summary with the fallback.
app.post('/api/leads/:id/reanalyse', rateLimit(10, 60_000), async (req, res) => {
  try {
    const lead = (await supabaseDataService.getLeads(true)).find((item) => item.id === req.params.id);
    if (!lead) return res.status(404).json({ error: 'Dossier introuvable.' });
    const analysis = await geminiService.analyzeReply(
      lead.raw_subject || '',
      lead.latest_reply_text || lead.raw_body,
      lead.sender_email
    );
    if (analysis.french_summary === AI_UNAVAILABLE_SUMMARY) {
      return res.status(503).json({
        success: false,
        error: 'Analyse IA toujours indisponible — réessayez plus tard.',
      });
    }
    const isReviewInbox =
      analysis.intent !== 'HOT_LEAD' ||
      Boolean(analysis.needs_review) ||
      (analysis.machinery_detected || []).length === 0;
    const updated = await supabaseDataService.updateLead(lead.id, {
      intent: analysis.intent,
      machinery_detected: analysis.machinery_detected || [],
      contact_name: analysis.contact_name || lead.contact_name,
      contact_phone: analysis.contact_phone || lead.contact_phone,
      ai_summary: personalizeUnavailableSummary(
        analysis.french_summary,
        analysis.contact_name || lead.company_name,
        lead.company_name
      ),
      match_score:
        analysis.equipment_fit_score ?? Math.round((analysis.confidence || 0.9) * 100),
      classification_confidence: analysis.confidence,
      equipment_fit_score: analysis.equipment_fit_score,
      needs_review: Boolean(analysis.needs_review),
      is_review_inbox: isReviewInbox,
    });
    // A confirmed offer gets the same deal enrichment as a fresh inbound
    // HOT_LEAD; a review-inbox reply keeps its triage-only update.
    if (!isReviewInbox && updated) {
      const enriched = await dealIntelligenceService.enrichLead(updated);
      await supabaseDataService.updateLead(lead.id, enriched);
      return res.json({ success: true, lead: enriched });
    }
    res.json({ success: true, lead: updated });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Analyse impossible.' });
  }
});

app.get('/api/agent-actions', async (_req, res) => {
  try { res.json(await supabaseDataService.getAgentActions()); }
  catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.patch('/api/agent-actions/:id', async (req, res) => {
  try {
    const status = req.body?.status;
    if (status !== 'scheduled' && status !== 'cancelled') {
      return res.status(400).json({ error: 'Choisissez valider ou annuler.' });
    }
    const currentAction = (await supabaseDataService.getAgentActions()).find(
      (item) => item.id === req.params.id
    );
    if (!currentAction) return res.status(404).json({ error: 'Action introuvable.' });
    if (status === 'scheduled' && currentAction.status !== 'pending_approval') {
      return res.status(409).json({ error: 'Cette action ne demande plus de validation.' });
    }
    if (status === 'cancelled' && currentAction.status !== 'pending_approval' && currentAction.status !== 'scheduled') {
      return res.status(409).json({ error: 'Cette action est déjà terminée.' });
    }
    const action = await supabaseDataService.updateAgentAction(req.params.id, {
      status,
      error: status === 'cancelled' ? 'Annulé par l’utilisateur.' : null,
      ...(status === 'scheduled'
        ? { payload: { ...currentAction.payload, approvedByUser: true } }
        : {}),
    });
    if (!action) return res.status(404).json({ error: 'Action introuvable.' });
    if (status === 'scheduled') void agentOrchestrator.tick();
    res.json(action);
  } catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.get('/api/watchlists', async (_req, res) => {
  try { res.json(await supabaseDataService.getWatchlists()); }
  catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.post('/api/watchlists', async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const keywords = Array.isArray(body.keywords) ? body.keywords.map(String).map((v: string) => v.trim()).filter(Boolean).slice(0, 20) : [];
    if (!name || keywords.length === 0) return res.status(400).json({ error: 'Un nom et un mot de recherche sont obligatoires.' });
    const rule = await supabaseDataService.createWatchlist({
      name, keywords, enabled: body.enabled !== false,
      min_year: Number.isFinite(body.min_year) ? Number(body.min_year) : null,
      max_hours: Number.isFinite(body.max_hours) ? Number(body.max_hours) : null,
      max_price_chf: Number.isFinite(body.max_price_chf) ? Number(body.max_price_chf) : null,
      cantons: Array.isArray(body.cantons) ? body.cantons.map((value: unknown) => normalizeCantonCode(String(value))).filter((v: string) => v !== 'CH') : [],
    });
    res.status(201).json(rule);
  } catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.patch('/api/watchlists/:id', async (req, res) => {
  try {
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === 'string') patch.name = req.body.name.trim();
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;
    if (Array.isArray(req.body?.keywords)) patch.keywords = req.body.keywords.map(String).map((v: string) => v.trim()).filter(Boolean).slice(0, 20);
    for (const key of ['min_year', 'max_hours', 'max_price_chf']) {
      if (key in (req.body || {})) {
        const value = req.body[key];
        patch[key] = value === null || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
      }
    }
    const rule = await supabaseDataService.updateWatchlist(req.params.id, patch);
    if (!rule) return res.status(404).json({ error: 'Liste introuvable.' });
    res.json(rule);
  } catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.delete('/api/watchlists/:id', async (req, res) => {
  try { res.json({ success: await supabaseDataService.deleteWatchlist(req.params.id) }); }
  catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.patch('/api/leads/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const patch: Record<string, any> = {};

    const validStatuses = [
      'new',
      'contacted',
      'inspection_scheduled',
      'inspected',
      'negotiating',
      'purchased',
      'closed',
      'passed',
      'archived',
      'deleted',
    ];
    if (body.lead_status && validStatuses.includes(body.lead_status)) {
      patch.lead_status = body.lead_status;
    }
    if ('is_review_inbox' in body) patch.is_review_inbox = Boolean(body.is_review_inbox);
    if ('next_action' in body) patch.next_action = body.next_action ? String(body.next_action) : null;
    if ('next_action_due_at' in body) patch.next_action_due_at = body.next_action_due_at || null;
    if ('inspection_date' in body) patch.inspection_date = body.inspection_date || null;
    if ('inspection_location' in body) {
      patch.inspection_location = body.inspection_location ? String(body.inspection_location) : null;
    }
    if ('inspection_notes' in body) {
      patch.inspection_notes = body.inspection_notes ? String(body.inspection_notes) : null;
    }
    if ('pass_reason' in body) patch.pass_reason = body.pass_reason ? String(body.pass_reason) : null;
    if ('estimated_purchase_value_chf' in body) {
      patch.estimated_purchase_value_chf =
        body.estimated_purchase_value_chf !== null && body.estimated_purchase_value_chf !== ''
          ? Number(body.estimated_purchase_value_chf)
          : null;
    }
    if ('estimated_resale_value_chf' in body) {
      patch.estimated_resale_value_chf =
        body.estimated_resale_value_chf !== null && body.estimated_resale_value_chf !== ''
          ? Number(body.estimated_resale_value_chf)
          : null;
    }
    if ('actual_purchase_value_chf' in body) {
      patch.actual_purchase_value_chf =
        body.actual_purchase_value_chf !== null && body.actual_purchase_value_chf !== ''
          ? Number(body.actual_purchase_value_chf)
          : null;
    }
    if (body.profit_calculation && typeof body.profit_calculation === 'object') {
      patch.profit_calculation = profitCalculation(body.profit_calculation);
      patch.purchase_price_chf = patch.profit_calculation.purchase_chf;
      patch.transport_cost_chf = patch.profit_calculation.transport_chf;
      patch.estimated_resale_chf = patch.profit_calculation.resale_chf;
      patch.estimated_margin_chf = patch.profit_calculation.net_profit_chf;
    }
    if (Array.isArray(body.call_history)) patch.call_history = body.call_history;
    if (Array.isArray(body.machinery_detected)) patch.machinery_detected = body.machinery_detected;
    if (typeof body.contact_name === 'string') patch.contact_name = body.contact_name;
    if (typeof body.contact_phone === 'string') patch.contact_phone = body.contact_phone;

    const updated = await supabaseDataService.updateLead(id, patch);
    if (!updated) {
      return res.status(404).json({ error: 'Dossier introuvable' });
    }
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// Explicit Human-Reviewed Reply from CRM Deal Card
app.post('/api/leads/:id/reply', rateLimit(15, 60_000), async (req, res) => {
  try {
    const { id } = req.params;
    const { subject, body } = req.body || {};
    if (!subject || !body) {
      return res.status(400).json({ error: 'Le sujet et le message sont obligatoires.' });
    }

    const leads = await supabaseDataService.getLeads();
    const lead = leads.find((l) => l.id === id);
    if (!lead) {
      return res.status(404).json({ error: 'Dossier introuvable.' });
    }

    const settings = await supabaseDataService.getSettings();
    // Strip here too, not only inside sendMail: the stored reply history
    // and outbound log must match what was actually sent. A subject typed
    // by hand with a {{company_name}} token used to be stored verbatim
    // while the sent copy was stripped, so Dossiers showed the placeholder.
    const cleanSubject = resolveSubjectPlaceholders(String(subject).trim(), lead.company_name);
    const cleanBody = stripUnreplacedPlaceholders(String(body).trim());
    const sendResult = await smtpService.sendMail({
      to: lead.sender_email,
      subject: cleanSubject,
      text: cleanBody,
      fromName: `${settings.sender_name} - JIMY EXPORT`,
      replyTo: settings.sender_email,
    });

    if (!sendResult.success) {
      return res.status(400).json({
        success: false,
        error: sendResult.error || 'Failed to send reply via SMTP',
      });
    }

    const nowIso = new Date().toISOString();
    const existingReplies = Array.isArray(lead.reply_history) ? lead.reply_history : [];
    const updatedLead = await supabaseDataService.updateLead(lead.id, {
      lead_status: lead.lead_status === 'new' ? 'contacted' : lead.lead_status,
      reply_history: [
        ...existingReplies,
        {
          id: `rep-${Date.now()}`,
          sent_at: nowIso,
          subject: cleanSubject,
          body: cleanBody,
          message_id: sendResult.messageId || null,
        },
      ],
    });

    const lang = getLanguageForCanton(lead.canton || 'VD');
    await supabaseDataService.addOutboundLog({
      company_id: lead.company_id || 'manual-reply',
      language: lang,
      subject: cleanSubject,
      body_snippet: cleanBody.substring(0, 180),
      full_body: cleanBody,
      recipient_email: lead.sender_email,
      company_name: lead.company_name || lead.sender_email,
      canton: lead.canton || 'CH',
      delivery_status: sendResult.deliveryStatus || 'accepted',
      smtp_message_id: sendResult.messageId || null,
    });

    res.json({
      success: true,
      messageId: sendResult.messageId,
      lead: updatedLead,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to send reply' });
  }
});

app.delete('/api/leads/:id', async (req, res) => {
  try {
    await supabaseDataService.deleteLead(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 5. Equipment Records (Structured Machine Registry)
app.get('/api/equipment', async (req, res) => {
  try {
    const leadId = req.query.leadId ? String(req.query.leadId) : undefined;
    const records = await supabaseDataService.getEquipmentRecords(leadId);
    res.json(records);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.post('/api/equipment', async (req, res) => {
  try {
    const b = req.body || {};
    const record = await supabaseDataService.createEquipmentRecord({
      lead_id: b.lead_id || null,
      company_id: b.company_id || null,
      category: String(b.category || 'Excavator'),
      brand: String(b.brand || ''),
      model: String(b.model || ''),
      year: b.year ? Number(b.year) : null,
      serial_number: b.serial_number ? String(b.serial_number) : null,
      operating_hours: b.operating_hours ? Number(b.operating_hours) : null,
      tonnage: b.tonnage ? Number(b.tonnage) : null,
      condition: String(b.condition || 'Bon état'),
      location_canton: b.location_canton ? normalizeCantonCode(String(b.location_canton)) : null,
      asking_price_raw: b.asking_price_raw ? String(b.asking_price_raw) : null,
      asking_price_amount: b.asking_price_amount !== undefined ? Number(b.asking_price_amount) : null,
      asking_price_currency: b.asking_price_currency || 'CHF',
      asking_price_chf: b.asking_price_chf !== undefined ? Number(b.asking_price_chf) : null,
      target_buy_price_chf:
        b.target_buy_price_chf !== undefined && b.target_buy_price_chf !== null
          ? Number(b.target_buy_price_chf)
          : null,
      estimated_export_value_chf:
        b.estimated_export_value_chf !== undefined && b.estimated_export_value_chf !== null
          ? Number(b.estimated_export_value_chf)
          : null,
      decision_status: b.decision_status || 'evaluating',
      notes: b.notes ? String(b.notes) : null,
    });
    res.status(201).json(record);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to create equipment record' });
  }
});

app.patch('/api/equipment/:id', async (req, res) => {
  try {
    const updated = await supabaseDataService.updateEquipmentRecord(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Machine introuvable' });
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.delete('/api/equipment/:id', async (req, res) => {
  try {
    await supabaseDataService.deleteEquipmentRecord(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 6. Companies (Verified Swiss Contractors Directory)
app.get('/api/companies', async (_req, res) => {
  try {
    const companies = await supabaseDataService.getCompanies();
    // Heal old rows in the background: any fetched company still missing
    // its logo gets scraped from its own website (throttled, non-blocking;
    // the next refresh shows the logos that landed).
    maybeBackfillMissingCompanyLogos();
    maybeBackfillCompanyEnrichment();
    res.json(companies);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// Manual logo backfill for companies already in Targets (admin session).
// The same backfill also runs automatically at startup and, throttled,
// when the companies list is opened.
app.post('/api/companies/backfill-logos', async (_req, res) => {
  try {
    const result = await backfillMissingCompanyLogos();
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Logo backfill failed' });
  }
});

app.post('/api/companies/backfill-enrichment', async (req, res) => {
  try { res.json(await backfillCompanyEnrichment({ force: Boolean(req.body?.force), notify: true })); }
  catch (err: any) { res.status(500).json({ error: err?.message || 'Enrichment backfill failed' }); }
});
app.post('/api/companies/:id/call-log', async (req, res) => {
  try {
    const outcomes = ['interested','callback','not_interested','no_answer','machine_available'];
    if (!outcomes.includes(req.body?.outcome)) return res.status(400).json({ error: 'Résultat d’appel invalide.' });
    const updated = await supabaseDataService.addCompanyCallLog(req.params.id, {
      outcome: req.body.outcome,
      note: req.body.note ? String(req.body.note).slice(0, 1000) : null,
      callback_at: req.body.callback_at || null,
      actor: adminActorForToken(String(req.headers['x-admin-token'] || '')) || 'admin',
    });
    if (!updated) return res.status(404).json({ error: 'Société introuvable.' });
    res.status(201).json(updated);
  } catch (err: any) { res.status(500).json({ error: err?.message }); }
});
app.get('/api/opportunities', async (_req, res) => { res.json(await supabaseDataService.getOpportunities()); });
app.post('/api/opportunities', async (req, res) => {
  const opp = sanitizeOpportunity(req.body);
  if (!opp) return res.status(400).json({ error: 'Opportunité invalide (entreprise, machine et source requis).' });
  const { opportunity, created } = await supabaseDataService.addOpportunity(opp);
  if (created) await telegramService.sendOpportunityAlert(opportunity).catch(() => null);
  res.status(created ? 201 : 200).json({ opportunity, created });
});
app.patch('/api/opportunities/:id', async (req, res) => {
  const status = ['new','seen','contacted','dismissed','closed'].includes(req.body?.status) ? req.body.status : undefined;
  const updated = await supabaseDataService.updateOpportunity(req.params.id, status ? { status } : {});
  if (!updated) return res.status(404).json({ error: 'Opportunité introuvable.' });
  res.json(updated);
});
app.get('/api/market-listings', async (_req, res) => { res.json(await supabaseDataService.getMarketListings()); });
app.post('/api/market-listings', async (req, res) => {
  const b = req.body || {};
  if (!b.brand || !b.model || !(Number(b.asking_price_chf) > 0)) return res.status(400).json({ error: 'Marque, modèle et prix demandé requis.' });
  const listing = await supabaseDataService.addMarketListing({
    id: '', brand: String(b.brand).slice(0,60), model: String(b.model).slice(0,60),
    year: Number(b.year) || null, hours: Number(b.hours) || null,
    asking_price_chf: Number(b.asking_price_chf), location: b.location || null,
    canton: b.canton ? String(b.canton).toUpperCase().slice(0,2) : null,
    listed_at: b.listed_at || null, condition: b.condition || null,
    source_url: b.source_url || null, created_at: new Date().toISOString(),
  });
  res.status(201).json(listing);
});
// Public seller portal: no account, honeypot + rate limit, creates a dossier.
app.post('/api/seller-portal', rateLimit(5, 3600_000), async (req, res) => {
  try {
    const b = req.body || {};
    if (b.website_hp) return res.json({ ok: true }); // honeypot: silently drop bots
    const machine = String(b.machine || '').trim().slice(0, 160);
    const contact = String(b.contact || '').trim().slice(0, 160);
    if (!machine || !contact) return res.status(400).json({ error: 'Machine et contact requis.' });
    const photos = Array.isArray(b.photo_urls) ? b.photo_urls.filter((u:any)=>/^https?:\/\//.test(String(u))).slice(0,6) : [];
    const lead = await supabaseDataService.createLead({
      company_name: String(b.company || contact).slice(0,160),
      canton: b.canton ? String(b.canton).toUpperCase().slice(0,2) : 'CH',
      sender_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? contact.toLowerCase() : 'seller-portal@jimyexport.ch',
      raw_subject: `Portail vendeur: ${machine}`,
      raw_body: [machine, b.hours?`Heures: ${b.hours}`:'', b.price?`Prix souhaité: ${b.price}`:'', `Contact: ${contact}`, b.message||''].filter(Boolean).join('\n'),
      intent: 'HOT_LEAD', machinery_detected: [{ type: machine, make_model: machine, hours: Number(b.hours)||null, asking_price_amount: Number(b.price)||null, asking_price_currency: 'CHF' }],
      contact_name: contact, contact_phone: normalizeSwissPhone(contact),
      lead_status: 'new', ai_summary: `Machine proposée via le portail vendeur: ${machine}.`,
      match_score: 90, equipment_fit_score: 90, needs_review: true,
      seller_photos: photos, source: 'seller_portal',
    } as any);
    await telegramService.sendText(`🚜 <b>Machine proposée (portail vendeur)</b>\n${machine}\nContact: ${contact}`, photos).catch(()=>null);
    res.status(201).json({ ok: true, lead_id: lead.id });
  } catch (err: any) { res.status(500).json({ error: err?.message }); }
});

app.post('/api/companies', async (req, res) => {
  try {
    const {
      name,
      email,
      canton,
      phone,
      domain,
      industry,
      contact_person,
      address,
      postal_code,
      city,
      language,
      notes,
      source,
      website,
      logo_url,
      confidence,
      verified_email,
      stock_status,
    } = req.body || {};

    if (!name || !canton) {
      return res
        .status(400)
        .json({ error: 'Le nom de la société et le canton sont obligatoires.' });
    }

    const cleanCanton = normalizeCantonCode(String(canton));
    const resolvedLang = resolveCompanyLanguage({
      canton: cleanCanton,
      language: language || null,
    });

    const created = await supabaseDataService.addCompany({
      name: String(name).trim(),
      email: email ? String(email).trim().toLowerCase() : '',
      canton: cleanCanton,
      language: resolvedLang,
      phone: normalizeSwissPhone(phone) || (phone ? String(phone).trim() : null),
      domain: domain ? String(domain).trim() : null,
      industry: industry ? String(industry).trim() : 'civil_engineering',
      contact_person: contact_person ? String(contact_person).trim() : null,
      address: address ? String(address).trim() : null,
      postal_code: postal_code ? String(postal_code).trim() : null,
      city: city ? String(city).trim() : null,
      notes: notes ? String(notes).trim() : null,
      source: source || 'manual',
      website: website ? String(website).trim() : null,
      logo_url: normalizeLogoUrl(logo_url ? String(logo_url) : null),
      confidence: typeof confidence === 'number' ? confidence : 1.0,
      verified_email:
        typeof verified_email === 'boolean'
          ? verified_email
          : Boolean(email && String(email).includes('@')),
      stock_status: stock_status || 'unknown',
      last_contacted_at: null,
    });

    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to add company' });
  }
});

app.patch('/api/companies/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const patch: Record<string, any> = {};

    if (typeof body.name === 'string') patch.name = body.name.trim();
    if (typeof body.email === 'string') {
      patch.email = body.email.trim().toLowerCase();
      if (!('verified_email' in body)) {
        patch.verified_email = Boolean(patch.email && patch.email.includes('@'));
      }
    }
    if (typeof body.verified_email === 'boolean') patch.verified_email = body.verified_email;
    if (typeof body.canton === 'string') patch.canton = normalizeCantonCode(body.canton);
    if (body.language === 'de' || body.language === 'fr' || body.language === 'it') {
      patch.language = body.language;
    }
    if ('phone' in body) patch.phone = body.phone ? (normalizeSwissPhone(body.phone) || String(body.phone).trim()) : null;
    if ('phone_source_url' in body) patch.phone_source_url = body.phone_source_url || null;
    if ('opening_hours' in body) patch.opening_hours = body.opening_hours ? parseOpeningHours(body.opening_hours) : null;
    if ('fleet' in body) patch.fleet = sanitizeFleet(body.fleet);
    if ('gallery' in body) patch.gallery = sanitizeGallery(body.gallery);
    if ('contacts' in body) patch.contacts = sanitizeContacts(body.contacts);
    if ('latitude' in body || 'longitude' in body) { const g = validCoordinates(body.latitude, body.longitude); patch.latitude = g?.latitude ?? null; patch.longitude = g?.longitude ?? null; }
    if ('domain' in body) patch.domain = body.domain ? String(body.domain).trim() : null;
    if ('contact_person' in body) {
      patch.contact_person = body.contact_person ? String(body.contact_person).trim() : null;
    }
    if ('address' in body) patch.address = body.address ? String(body.address).trim() : null;
    if ('postal_code' in body) patch.postal_code = body.postal_code ? String(body.postal_code).trim() : null;
    if ('city' in body) patch.city = body.city ? String(body.city).trim() : null;
    if ('notes' in body) patch.notes = body.notes ? String(body.notes).trim() : null;
    if ('website' in body) patch.website = body.website ? String(body.website).trim() : null;
    if ('logo_url' in body)
      patch.logo_url = body.logo_url ? normalizeLogoUrl(String(body.logo_url)) : null;
    if (typeof body.unsubscribed === 'boolean') patch.unsubscribed = body.unsubscribed;
    if (
      body.stock_status === 'unknown' ||
      body.stock_status === 'has_stock' ||
      body.stock_status === 'no_stock_temporarily' ||
      body.stock_status === 'opted_out'
    ) {
      patch.stock_status = body.stock_status;
    }

    const updated = await supabaseDataService.updateCompany(id, patch);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to update company' });
  }
});

app.delete('/api/companies/:id', async (req, res) => {
  try {
    await supabaseDataService.deleteCompany(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete company' });
  }
});

// Bulk Insert Companies (from Business Card Scanner or Verified Import)
// NEVER fabricates fake emails when email is blank!
app.post('/api/companies/bulk', async (req, res) => {
  try {
    const { companies } = req.body || {};
    if (!Array.isArray(companies) || companies.length === 0) {
      return res.status(400).json({ error: 'Une liste de sociétés est obligatoire' });
    }

    const sanitizedList = companies
      .filter((c: any) => c && c.name && String(c.name).trim())
      .map((c: any) => {
        const cleanCanton = normalizeCantonCode(String(c.canton || 'VD'));
        const cleanEmail = c.email ? String(c.email).trim().toLowerCase() : '';
        const hasValidEmail = Boolean(cleanEmail && cleanEmail.includes('@'));
        const language = resolveCompanyLanguage({
          canton: cleanCanton,
          language: c.language || null,
        });

        return {
          name: String(c.name).trim(),
          email: cleanEmail,
          verified_email:
            typeof c.verified_email === 'boolean' ? c.verified_email && hasValidEmail : hasValidEmail,
          canton: cleanCanton,
          language,
          phone: c.phone ? String(c.phone).trim() : null,
          domain: c.domain ? String(c.domain).trim() : null,
          industry: c.industry || 'civil_engineering',
          contact_person: c.contact_person ? String(c.contact_person).trim() : null,
          address: c.address ? String(c.address).trim() : null,
          postal_code: c.postal_code ? String(c.postal_code).trim() : null,
          city: c.city ? String(c.city).trim() : null,
          unsubscribed: Boolean(c.unsubscribed),
          last_contacted_at: null,
          notes: c.notes ? String(c.notes).trim() : null,
          source: c.source || 'ocr',
          confidence: typeof c.confidence === 'number' ? c.confidence : 0.9,
          stock_status: c.stock_status || 'unknown',
        };
      });

    const result = await supabaseDataService.addCompaniesBulk(sanitizedList);
    res.status(201).json({
      success: true,
      added: result.added,
      updated: result.updated,
      skipped: result.skipped,
      companies: result.companies,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to bulk add companies' });
  }
});

// Verified CSV Import for Contractors
app.post('/api/companies/import-csv', async (req, res) => {
  try {
    const { csvText } = req.body || {};
    if (!csvText || typeof csvText !== 'string') {
      return res.status(400).json({ error: 'Le contenu CSV est obligatoire' });
    }

    const parsedRows = parseCsvContent(csvText);
    if (parsedRows.length === 0) {
      return res.status(400).json({ error: 'Aucune société valide trouvée dans le fichier CSV.' });
    }

    const mapped = parsedRows
      .map((r) => {
        const name =
          r.name || r.company || r.entreprise || r.firma || r['company name'] || r['nom'] || '';
        const email = r.email || r.mail || r['e-mail'] || r.courriel || '';
        const cantonRaw = r.canton || r.kanton || r.state || 'VD';
        const phone = r.phone || r.telephone || r.téléphone || r.tel || r.telefon || '';
        const contactPerson =
          r.contact_person || r.contact || r.person || r.ansprechpartner || '';
        const city = r.city || r.ville || r.ort || '';
        const postalCode = r.postal_code || r.npa || r.plz || r.zip || '';
        const address = r.address || r.adresse || r.strasse || '';
        const domain = r.domain || '';
        const website = r.website || r.site || '';
        const logoUrl = r.logo_url || r.logo || '';
        const notes = r.notes || r.remarques || r.notizen || '';
        const languageRaw = (r.language || r.langue || r.sprache || '').toLowerCase().trim();

        const cleanCanton = normalizeCantonCode(cantonRaw);
        const cleanEmail = email.trim().toLowerCase();
        const hasValidEmail = Boolean(cleanEmail && cleanEmail.includes('@'));

        return {
          name: name.trim(),
          email: cleanEmail,
          verified_email: hasValidEmail,
          canton: cleanCanton,
          language: resolveCompanyLanguage({
            canton: cleanCanton,
            language:
              languageRaw === 'de' || languageRaw === 'fr' || languageRaw === 'it'
                ? languageRaw
                : null,
          }),
          phone: phone ? phone.trim() : null,
          domain: domain ? domain.trim() : null,
          website: website ? website.trim() : null,
          logo_url: normalizeLogoUrl(logoUrl ? logoUrl.trim() : null),
          industry: 'civil_engineering',
          contact_person: contactPerson ? contactPerson.trim() : null,
          address: address ? address.trim() : null,
          postal_code: postalCode ? postalCode.trim() : null,
          city: city ? city.trim() : null,
          notes: notes ? notes.trim() : null,
          source: 'csv_import' as const,
          confidence: 1.0,
        };
      })
      .filter((c) => Boolean(c.name));

    const result = await supabaseDataService.addCompaniesBulk(mapped);
    res.json({
      success: true,
      totalRows: parsedRows.length,
      added: result.added,
      updated: result.updated,
      skipped: result.skipped,
      companies: result.companies,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'CSV import failed' });
  }
});

// CSV Export for Contractors (with CSV formula injection protection)
app.get('/api/companies/export-csv', async (_req, res) => {
  try {
    const companies = await supabaseDataService.getCompanies();
    const headers = [
      'Name',
      'Email',
      'Verified Email',
      'Canton',
      'Language',
      'Phone',
      'Contact Person',
      'Postal Code',
      'City',
      'Address',
      'Domain',
      'Website',
      'Logo URL',
      'Stock Status',
      'Unsubscribed',
      'Last Contacted At',
      'Notes',
    ];
    const rows = companies.map((c) => [
      sanitizeCsvCell(c.name),
      sanitizeCsvCell(c.email),
      sanitizeCsvCell(c.verified_email !== false && Boolean(c.email)),
      sanitizeCsvCell(c.canton),
      sanitizeCsvCell(c.language),
      sanitizeCsvCell(c.phone || ''),
      sanitizeCsvCell(c.contact_person || ''),
      sanitizeCsvCell(c.postal_code || ''),
      sanitizeCsvCell(c.city || ''),
      sanitizeCsvCell(c.address || ''),
      sanitizeCsvCell(c.domain || ''),
      sanitizeCsvCell(c.website || ''),
      sanitizeCsvCell(c.logo_url || ''),
      sanitizeCsvCell(c.stock_status || 'unknown'),
      sanitizeCsvCell(c.unsubscribed ? 'true' : 'false'),
      sanitizeCsvCell(c.last_contacted_at || ''),
      sanitizeCsvCell(c.notes || ''),
    ]);

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="jimiscout-contractors-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 7. Suppression Registry (Permanent Opt-Out & Domain Blocklist)
app.get('/api/suppressions', async (_req, res) => {
  try {
    const suppressions = await supabaseDataService.getSuppressions();
    res.json(suppressions);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.post('/api/suppressions', async (req, res) => {
  try {
    const { email, domain, companyName, reason } = req.body || {};
    if (!email && !domain) {
      return res.status(400).json({ error: 'Une adresse ou un domaine est obligatoire.' });
    }
    const entry = await supabaseDataService.addSuppression({
      email: email ? String(email) : null,
      domain: domain ? String(domain) : null,
      companyName: companyName ? String(companyName) : null,
      reason: reason || 'manual_opt_out',
      unsubscribed: true,
    });
    res.status(201).json(entry);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.delete('/api/suppressions/:id', async (req, res) => {
  try {
    await supabaseDataService.removeSuppression(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 8. AI Multimodal Vision: Scan Business Cards from Image(s)
app.post('/api/scan-business-card', rateLimit(15, 60_000), async (req, res) => {
  try {
    const { images, image, mimeType } = req.body || {};
    const imageList: Array<{ base64: string; mimeType?: string }> = [];

    if (Array.isArray(images)) {
      for (const img of images) {
        if (typeof img === 'string') {
          imageList.push({ base64: img });
        } else if (img && img.base64) {
          imageList.push({ base64: img.base64, mimeType: img.mimeType });
        }
      }
    } else if (image && typeof image === 'string') {
      imageList.push({ base64: image, mimeType });
    }

    if (imageList.length === 0) {
      return res.status(400).json({
        error: 'Ajoutez au moins une photo de carte de visite.',
      });
    }

    const extraction = await geminiService.extractBusinessCards(imageList);
    res.json({
      success: true,
      count: extraction.cards.length,
      cards: extraction.cards,
    });
  } catch (err: any) {
    console.error('[API /api/scan-business-card] Error:', err);
    res.status(500).json({
      error: err?.message || 'Failed to analyze business card with AI',
    });
  }
});

// 9. Outbound Logs & Safe CSV Export
app.get('/api/logs', async (_req, res) => {
  try {
    const logs = await supabaseDataService.getOutboundLogs();
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.get('/api/logs/export-csv', async (_req, res) => {
  try {
    const logs = await supabaseDataService.getOutboundLogs();
    const headers = [
      'Date',
      'Company',
      'Email',
      'Canton',
      'Language',
      'Subject',
      'Delivery Status',
      'SMTP Message ID',
    ];
    const rows = logs.map((l) => [
      sanitizeCsvCell(new Date(l.sent_at).toISOString()),
      sanitizeCsvCell(l.company_name || ''),
      sanitizeCsvCell(l.recipient_email || ''),
      sanitizeCsvCell(l.canton || ''),
      sanitizeCsvCell(l.language.toUpperCase()),
      sanitizeCsvCell(l.subject || ''),
      sanitizeCsvCell(l.delivery_status),
      sanitizeCsvCell(l.smtp_message_id || ''),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="jimiscout-outbound-logs-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.delete('/api/logs/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await supabaseDataService.deleteOutboundLog(id);
    res.json({ success: true, id });
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

// 10. Live IMAP Inbox Poll (delegates to inboundService with post-processing \Seen guarantees)
app.post('/api/imap/poll', rateLimit(10, 60_000), async (_req, res) => {
  try {
    const processedResults: Array<{
      senderEmail: string;
      subject: string;
      intent: string;
      leadId: string | null;
      isNew: boolean;
    }> = [];

    let newLeadsCount = 0;

    const pollResult = await imapService.pollOnce(async (msg) => {
      const outcome = await inboundService.processInboundMessage({
        senderEmail: msg.senderEmail,
        companyName: msg.senderName,
        rawSubject: msg.subject,
        rawBody: msg.bodyText,
        latestReplyText: msg.latestReplyText,
        messageId: msg.messageId,
        inReplyTo: msg.inReplyTo,
        references: msg.references,
        imapUid: msg.uid,
        uidValidity: msg.uidValidity,
        receivedAt: msg.receivedAt.toISOString(),
        isBounce: msg.isBounce ?? msg.isBounceReport,
        bouncedRecipient: msg.bouncedRecipient,
        source: 'imap',
      });

      const isNew = Boolean(outcome.lead && !outcome.isDuplicate);
      if (isNew) {
        newLeadsCount++;
      }

      processedResults.push({
        senderEmail: msg.senderEmail,
        subject: msg.subject,
        intent: outcome.analysis.intent,
        leadId: outcome.lead?.id || null,
        isNew,
      });
    });

    if (!pollResult.success) {
      return res.status(400).json({
        success: false,
        error: pollResult.error || 'IMAP poll failed',
        message: 'La vérification des réponses a échoué.',
        messagesProcessed: 0,
      });
    }

    const plural = (count: number, one: string, many: string) =>
      count === 1 ? one : many;
    res.json({
      success: true,
      messagesProcessed: newLeadsCount,
      totalChecked: processedResults.length,
      skippedOverlap: pollResult.skippedOverlap,
      results: processedResults,
      message:
        processedResults.length === 0
          ? 'Aucun nouveau message à vérifier.'
          : `${processedResults.length} ${plural(
              processedResults.length,
              'message vérifié',
              'messages vérifiés'
            )}, ${newLeadsCount} ${plural(
              newLeadsCount,
              'nouvelle réponse',
              'nouvelles réponses'
            )}.`,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'IMAP polling error',
    });
  }
});

// 11. Test Email Dispatch via Real SMTP
app.post('/api/test-email', rateLimit(10, 60_000), async (req, res) => {
  try {
    const settings = await supabaseDataService.getSettings();
    const { targetEmail, language = 'fr', customSubject, customBody } = req.body || {};
    const recipient = (targetEmail || settings.sender_email || '').trim();

    if (!recipient) {
      return res.status(400).json({ success: false, error: 'L’adresse du destinataire est obligatoire' });
    }

    let subject = customSubject;
    let body = customBody;
    let html = req.body?.customHtml;

    const templateParams = {
      companyName: 'Entreprise BTP Suisse SA',
      recipientName: undefined,
      canton: language === 'de' ? 'ZH' : language === 'it' ? 'TI' : 'VD',
      senderName: settings.sender_name,
      senderEmail: settings.sender_email,
      senderPhone: settings.sender_phone,
      tone: settings.tone,
      hooks: settings.hooks,
      equipmentFocus: settings.equipment_focus,
    };

    const rendered =
      language === 'de'
        ? generateDeTemplate(templateParams)
        : language === 'it'
        ? generateItTemplate(templateParams)
        : generateFrTemplate(templateParams);

    if (!subject) subject = rendered.subject;
    if (!body) body = rendered.body;
    if (!html) html = rendered.html;

    // Custom subject/body typed in by hand can still carry a {{...}}
    // placeholder — strip it here too (smtpService.sendMail re-checks).
    subject = stripUnreplacedPlaceholders(subject);
    body = stripUnreplacedPlaceholders(body);
    html = html ? stripUnreplacedPlaceholders(html) : html;

    const result = await smtpService.sendMail({
      to: recipient,
      subject,
      text: body,
      html,
      fromName: `${settings.sender_name} - JIMY EXPORT`,
      replyTo: settings.sender_email,
    });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        recipient,
        error: result.error || 'SMTP send failed',
      });
    }

    res.json({
      success: true,
      recipient,
      messageId: result.messageId,
      deliveryStatus: result.deliveryStatus,
      previewSubject: subject,
      previewSnippet: body.substring(0, 150) + '...',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to send test email' });
  }
});

// 12. Test Telegram Push Alert
app.post('/api/test-telegram', rateLimit(10, 60_000), async (_req, res) => {
  try {
    const botCheck = await telegramService.verifyBot();
    if (!botCheck.connected) {
      return res.status(400).json({
        success: false,
        error: botCheck.error || 'Telegram Bot verification failed',
        message: `Alerte test impossible : ${botCheck.error || 'Telegram Bot verification failed'}`,
      });
    }

    const settings = await supabaseDataService.getSettings();
    const companies = await supabaseDataService.getCompanies();
    const leads = await supabaseDataService.getLeads();

    const latestLead = leads[0];
    if (latestLead) {
      const tgRes = await telegramService.sendDealNotification({
        leadId: latestLead.id,
        companyName: latestLead.company_name || 'Contractor',
        canton: latestLead.canton || 'CH',
        machinery: latestLead.machinery_detected,
        askingPrice: latestLead.machinery_detected[0]?.asking_price || undefined,
        sellerName: latestLead.contact_name || undefined,
        sellerPhone: latestLead.contact_phone || undefined,
        sellerEmail: latestLead.sender_email,
        summary: latestLead.ai_summary || latestLead.raw_body,
        imageUrls: (latestLead as any).seller_photos || [],
      });

      return res.json({
        success: tgRes.success,
        botUsername: botCheck.username,
        messageId: tgRes.messageId,
        error: tgRes.error,
        message: tgRes.success
          ? 'Alerte test envoyée.'
          : `L'alerte test n'a pas pu être envoyée : ${tgRes.error || 'Telegram a refusé le message.'}`,
      });
    }

    const tgRes = await telegramService.sendDealNotification({
      companyName: `JimiScout Live Check (${companies.length} contractors in pool)`,
      canton: settings.selected_cantons[0] || 'CH',
      machinery: [
        {
          type: 'Connectivity Verification',
          make_model: settings.equipment_focus.split(',')[0] || 'Heavy Machinery',
        },
      ],
      sellerName: settings.sender_name,
      sellerPhone: settings.sender_phone,
      sellerEmail: settings.sender_email,
      summary: `Connexion Telegram @${botCheck.username} opérationnelle. Cantons actifs : ${settings.selected_cantons.join(', ')}.`,
    });

    res.json({
      success: tgRes.success,
      botUsername: botCheck.username,
      messageId: tgRes.messageId,
      error: tgRes.error,
      message: tgRes.success
        ? 'Alerte test envoyée.'
        : `L'alerte test n'a pas pu être envoyée : ${tgRes.error || 'Telegram a refusé le message.'}`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// 13. Inbound Webhook & AI Triage Endpoint
const inboundWebhookHandler = async (req: express.Request, res: express.Response) => {
  const { senderEmail, companyName, canton, rawSubject, rawBody, messageId } = req.body || {};

  if (!senderEmail || !rawBody) {
    return res.status(400).json({
      error: 'L’adresse du vendeur et son message sont obligatoires.',
    });
  }

  try {
    const result = await inboundService.processInboundMessage({
      senderEmail: String(senderEmail),
      companyName: companyName ? String(companyName) : undefined,
      canton: canton ? String(canton) : undefined,
      rawSubject: rawSubject ? String(rawSubject) : 'Inbound Reply',
      rawBody: String(rawBody),
      messageId: messageId ? String(messageId) : undefined,
      source: req.path.includes('webhook') ? 'webhook' : 'manual_test',
    });

    res.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Inbound AI triage failed' });
  }
};

app.post('/api/webhooks/imap', rateLimit(30, 60_000), verifyWebhookAuth, inboundWebhookHandler);
app.post('/api/simulate-inbound', rateLimit(20, 60_000), inboundWebhookHandler);

app.post('/api/jimmy/chat', rateLimit(30, 60_000), async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Message requis.' });
  const [settings, leads, companies, logs] = await Promise.all([supabaseDataService.getSettings(), supabaseDataService.getLeads(), supabaseDataService.getCompanies(), supabaseDataService.getOutboundLogs()]);
  const context = `JimiScout: ${leads.length} dossiers, ${companies.length} sociétés, ${logs.length} emails. Agent ${settings.is_active ? 'actif':'en pause'}.`;
  try {
    const answer = await geminiService.chat(message, context);
    res.json(answer);
  } catch (err: any) {
    console.warn('[Jimmy chat] Gemini unavailable:', err?.message || err);
    // No `navigate` hint unless the user explicitly asked to open a page:
    // a greeting like "bonjour, test" must not offer a "Voir : Accueil"
    // button (QA issue 5).
    const navigate = resolveChatFallbackNavigate(message);
    res.json({
      ...(navigate ? { navigate } : {}),
      reply: navigate
        ? `Je suis prêt à vous aider. L’analyse Gemini est momentanément indisponible, mais je vous ouvre la page la plus utile pour votre demande. ${context}`
        : `Je suis prêt à vous aider. L’analyse Gemini est momentanément indisponible. ${context}`,
    });
  }
});

// Native PWA notification registration. The browser grants permission and sends
// an opaque subscription endpoint; no device or browser identity is stored.
app.get('/api/push/public-key', async (_req, res) => {
  const publicKey = webPushService.getPublicKey();
  if (!publicKey) return res.status(503).json({ error: 'Browser push is not configured.' });
  res.json({ publicKey });
});

app.post('/api/push/subscribe', async (req, res) => {
  try {
    await supabaseDataService.savePushSubscription(req.body);
    res.status(201).json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || 'Unable to enable browser notifications.' });
  }
});

// 14. Scheduler Status & Outbound Dispatch Execution Step
app.get('/api/scheduler/status', async (_req, res) => {
  try {
    const status = await outboundScheduler.getStatus();
    res.json(status);
  } catch (err: any) {
    res.status(500).json({ error: err?.message });
  }
});

app.post('/api/worker/step', rateLimit(20, 60_000), async (req, res) => {
  try {
    if (safePreview) {
      return res.status(409).json({
        status: 'preview_only',
        message: 'Les envois sont désactivés dans l’aperçu local.',
      });
    }
    const manualOverride = Boolean(req.body?.manualOverride);
    const companyId = req.body?.companyId ? String(req.body.companyId) : undefined;

    const outcome = await outboundScheduler.executeStep({
      manualOverride,
      companyId,
    });

    if (outcome.status === 'dispatched') {
      return res.json(outcome);
    }

    return res.status(400).json(outcome);
  } catch (err: any) {
    res.status(500).json({
      status: 'error',
      message: err?.message || 'Outbound step failed',
    });
  }
});

app.get('/api/discovery/status', async (_req, res) => {
  try {
    res.json(await companyDiscoveryService.getStatus());
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load discovery status' });
  }
});

app.get('/api/discovery/records', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    res.json(await supabaseDataService.getDiscoveryRecords(limit));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load discovery records' });
  }
});

app.post('/api/discovery/step', rateLimit(10, 60_000), async (req, res) => {
  try {
    if (safePreview) {
      return res.status(409).json({
        status: 'preview_only',
        message: 'La recherche de sociétés est désactivée dans l’aperçu local.',
      });
    }
    const outcome = await companyDiscoveryService.executeStep({
      manualOverride: Boolean(req.body?.manualOverride),
    });
    res.status(outcome.status === 'completed' ? 200 : 400).json(outcome);
  } catch (err: any) {
    res.status(500).json({ status: 'error', message: err?.message || 'Discovery run failed' });
  }
});

// 14b. Standalone Zefix company check — read-only and independent.
// It only queries the Swiss commercial register and returns normalized
// entries. It never triggers discovery, never touches the queue, companies
// or leads, and never sends anything.
app.post('/api/zefix/search', rateLimit(15, 60_000), async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      return res.status(400).json({ error: 'Le nom de la société est obligatoire.' });
    }
    const maxEntries = Math.max(1, Math.min(10, Number(req.body?.maxEntries) || 5));
    const username = (process.env.ZEFIX_USERNAME || '').trim();
    const password = process.env.ZEFIX_PASSWORD || '';
    if (!username || !password) {
      return res.status(503).json({
        error:
          'Zefix n’est pas configuré sur ce serveur (ZEFIX_USERNAME / ZEFIX_PASSWORD manquants).',
      });
    }
    const entries = await searchZefixCompanies(name, maxEntries, username, password);
    res.json({ count: entries.length, entries });
  } catch (err: any) {
    if (err instanceof ZefixSearchError && err.status === 404) {
      return res.json({ count: 0, entries: [] });
    }
    if (err instanceof ZefixSearchError && (err.status === 401 || err.status === 403)) {
      return res.status(502).json({
        error: 'Zefix a refusé l’identifiant. Vérifiez les accès Zefix du serveur.',
      });
    }
    const status =
      err instanceof ZefixSearchError ? ` (HTTP ${err.status})` : '';
    res.status(502).json({ error: `La recherche Zefix a échoué${status}.` });
  }
});

// ----------------------------------------------------
// 14c. Monty ↔ Jimmy Agent API (spec 15 Dec 2026)
// Monty finds firms and proposes them; Jimmy gates and decides. The scoped
// MONTY_AGENT_TOKEN only works here — it cannot send email, change settings,
// unpause outreach, delete anything, or remove a suppression. When the token
// is not configured the routes answer 503, never open.
// ----------------------------------------------------
const agentIdempotencyStore = new IdempotencyStore();

function requireAgentAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const status = agentAuthStatus(req.headers.authorization, process.env.MONTY_AGENT_TOKEN);
  if (status === 'not_configured') {
    return res.status(503).json({
      error: 'agent_not_configured',
      message: 'MONTY_AGENT_TOKEN is not set on this server.',
    });
  }
  if (status !== 'ok') {
    return res.status(401).json({ error: 'unauthorized' });
  }
  return next();
}

async function loadAgentSnapshot(): Promise<AgentSnapshot> {
  const [settings, companies, suppressions, discoveryRecords, contactHistory] =
    await Promise.all([
      supabaseDataService.getSettings(),
      supabaseDataService.getCompanies(),
      supabaseDataService.getSuppressions(),
      supabaseDataService.getDiscoveryRecords(2000),
      supabaseDataService.getContactHistoryByEmail(),
    ]);
  return { settings, companies, suppressions, discoveryRecords, contactHistory };
}

function parseAgentCandidates(
  body: any,
  max: number
): { candidates: AgentCandidate[]; runId: string } | { error: string } {
  const candidates = body?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { error: 'candidates must be a non-empty array.' };
  }
  if (candidates.length > max) {
    return { error: `At most ${max} candidates per call.` };
  }
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || !String(candidate.name || '').trim()) {
      return { error: 'Every candidate needs a name.' };
    }
  }
  const runId =
    typeof body?.run_id === 'string' && body.run_id.trim()
      ? body.run_id.trim().slice(0, 128)
      : `run_${new Date().toISOString()}`;
  return { candidates: candidates as AgentCandidate[], runId };
}

app.get('/api/agent/briefing', rateLimit(10, 60_000), requireAgentAuth, async (_req, res) => {
  try {
    res.json(buildBriefing(await loadAgentSnapshot()));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to build agent briefing' });
  }
});

app.post(
  '/api/agent/candidates/check',
  rateLimit(10, 60_000),
  requireAgentAuth,
  async (req, res) => {
    try {
      const parsed = parseAgentCandidates(req.body, MAX_CHECK_CANDIDATES);
      if ('error' in parsed) return res.status(400).json({ error: parsed.error });
      const snapshot = await loadAgentSnapshot();
      res.json({ run_id: parsed.runId, results: checkCandidates(parsed.candidates, snapshot) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Agent candidate check failed' });
    }
  }
);

app.post('/api/agent/candidates', rateLimit(5, 60_000), requireAgentAuth, async (req, res) => {
  try {
    const parsed = parseAgentCandidates(req.body, MAX_SUBMIT_CANDIDATES);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });
    const idempotencyKey =
      String(req.headers['idempotency-key'] || '').trim().slice(0, 256) || null;
    const { response, replayed } = await submitWithIdempotency(
      agentIdempotencyStore,
      idempotencyKey,
      async () =>
        submitCandidates(parsed.runId, parsed.candidates, await loadAgentSnapshot(), {
          verifyEvidence: verifyEmailOnPage,
          verifyZefix: verifyCompanyWithZefix,
          addCompany: (company) => supabaseDataService.addCompany(company as any),
          addDiscoveryRecord: (record) => supabaseDataService.addDiscoveryRecord(record),
          audit: (action, details, entityId) =>
            supabaseDataService.recordAuditLog(action, 'agent_action', details, entityId),
        })
    );
    res.json({ run_id: parsed.runId, replayed, ...response });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Agent candidate submit failed' });
  }
});

app.post('/api/agent/opportunities', rateLimit(10, 60_000), requireAgentAuth, async (req, res) => {
  const items = Array.isArray(req.body?.opportunities) ? req.body.opportunities.slice(0, 25) : [req.body];
  const results = [];
  for (const item of items) {
    const opp = sanitizeOpportunity(item);
    if (!opp) { results.push({ accepted: false, reason: 'invalid' }); continue; }
    const { opportunity, created } = await supabaseDataService.addOpportunity(opp);
    if (created) await telegramService.sendOpportunityAlert(opportunity).catch(() => null);
    results.push({ accepted: true, created, id: opportunity.id });
  }
  res.json({ results });
});
app.post('/api/agent/market-listings', rateLimit(10, 60_000), requireAgentAuth, async (req, res) => {
  const items = Array.isArray(req.body?.listings) ? req.body.listings.slice(0, 50) : [req.body];
  let accepted = 0;
  for (const b of items) {
    if (!b?.brand || !b?.model || !(Number(b.asking_price_chf) > 0)) continue;
    await supabaseDataService.addMarketListing({ id:'', brand:String(b.brand).slice(0,60), model:String(b.model).slice(0,60),
      year:Number(b.year)||null, hours:Number(b.hours)||null, asking_price_chf:Number(b.asking_price_chf),
      location:b.location||null, canton:b.canton?String(b.canton).toUpperCase().slice(0,2):null,
      listed_at:b.listed_at||null, condition:b.condition||null, source_url:b.source_url||null, created_at:new Date().toISOString() });
    accepted++;
  }
  res.json({ accepted });
});

app.post(
  '/api/agent/runs/:run_id/report',
  rateLimit(10, 60_000),
  requireAgentAuth,
  async (req, res) => {
    try {
      const runId = String(req.params.run_id || '').slice(0, 128);
      const report = req.body && typeof req.body === 'object' ? req.body : {};
      await supabaseDataService.recordAuditLog(
        'monty_agent_run_report',
        'agent_action',
        JSON.stringify({ run_id: runId, ...report }).slice(0, 4000),
        runId
      );
      res.json({ ok: true, run_id: runId });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Agent run report failed' });
    }
  }
);

// ----------------------------------------------------
// Frontend Serving (Vite Middlewares in Dev, Static in Prod)
// ----------------------------------------------------
async function resolveAvailablePort(preferredPort: number): Promise<number> {
  const isIpv4PortFree = (port: number) =>
    new Promise<boolean>((resolve) => {
      const tester = net.createServer();
      tester.once('error', () => resolve(false));
      tester.once('listening', () => {
        tester.close(() => resolve(true));
      });
      tester.listen(port, '127.0.0.1');
    });

  if (await isIpv4PortFree(preferredPort)) {
    return preferredPort;
  }
  for (const candidate of [5173, 3005, 3001]) {
    if (await isIpv4PortFree(candidate)) {
      console.warn(
        `[Server] 127.0.0.1:${preferredPort} is occupied by another background service; binding JimiScout to port ${candidate}.`
      );
      return candidate;
    }
  }
  return preferredPort;
}

export async function startServer() {
  process.on('unhandledRejection', (reason: any) => {
    console.warn('[Server] Unhandled promise rejection:', reason?.message || reason);
  });
  process.on('uncaughtException', (err: any) => {
    console.warn('[Server] Uncaught exception:', err?.message || err);
  });
  const isDev = process.env.NODE_ENV !== 'production';
  const activePort = process.env.PORT ? PORT : await resolveAvailablePort(PORT);
  const httpServer = app.listen(activePort, () => {
    console.log(`🚀 JimiScout BTP server running at http://localhost:${activePort}`);
  });
  httpServer.on('error', (err: any) => {
    console.warn('[Server] HTTP server warning:', err?.message || err);
  });
  httpServer.on('clientError', (_err, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    }
  });

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        let template = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        if (vite) vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distPath, 'index.html'));
      });
    }
  }

  if (isProductionRuntime() && !getConfiguredAdminToken()) {
    console.warn(
      '[Security] JIMISCOUT_ADMIN_TOKEN is not set — admin API requests are refused in production until it is set in Railway. Set it to a long random token.'
    );
  }

  // Start background scheduler loop when running as a persistent server process
  if (!process.env.VERCEL && process.env.JIMISCOUT_DISABLE_DAEMON !== 'true' && !safePreview) {
    outboundScheduler.startDaemonLoop(60_000);
    agentOrchestrator.startDaemonLoop(60_000);
    companyDiscoveryService.startDaemonLoop(5 * 60_000);
    // Existing fetched companies get their logos too: scrape any missing
    // one from its own website shortly after boot (background, bounded).
    setTimeout(() => maybeBackfillMissingCompanyLogos(0), 15_000).unref?.();
    setTimeout(() => maybeBackfillCompanyEnrichment(0), 45_000).unref?.();
    setInterval(() => { void sendDueCallbackReminders().catch(() => null); }, 15 * 60_000).unref?.();
    imapService.startPolling(async (raw) => {
      console.log(`[Server:IMAP] Incoming message detected from ${raw.senderEmail}`);
      await inboundService.processInboundMessage({
        senderEmail: raw.senderEmail,
        companyName: raw.senderName,
        rawSubject: raw.subject,
        rawBody: raw.bodyText,
        latestReplyText: raw.latestReplyText,
        messageId: raw.messageId,
        inReplyTo: raw.inReplyTo,
        references: raw.references,
        imapUid: raw.uid,
        uidValidity: raw.uidValidity,
        receivedAt: raw.receivedAt.toISOString(),
        isBounce: raw.isBounce ?? raw.isBounceReport,
        bouncedRecipient: raw.bouncedRecipient,
        source: 'imap',
      });
    });
  }

  return httpServer;
}

// Only start listening automatically if server.ts is the main entrypoint (not imported by Vercel /api/index.ts or tests)
const isDirectRun =
  process.argv[1] &&
  (path.resolve(process.argv[1]) === path.resolve(__filename) ||
    process.argv[1].endsWith('/server.ts'));

if (isDirectRun) {
  process.on('unhandledRejection', (reason: any) => {
    console.warn('[Server] Unhandled promise rejection:', reason?.message || reason);
  });
  process.on('uncaughtException', (err: any) => {
    console.warn('[Server] Uncaught exception:', err?.message || err);
  });
  process.on('exit', (code) => {
    console.warn(`[Server] Process exiting with code ${code}`);
  });
  startServer();
}
