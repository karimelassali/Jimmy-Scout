import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Same bootstrap as the other suites: isolated in-memory storage, external
// services stubbed, daemon loops off, admin token set for the app import.
process.env.JIMISCOUT_STUB_EXTERNAL = 'true';
process.env.JIMISCOUT_USE_MEMORY_ONLY = 'true';
process.env.JIMISCOUT_DISABLE_DAEMON = 'true';
process.env.JIMISCOUT_ADMIN_TOKEN = 'test-admin-token';
process.env.WEBHOOK_SECRET = 'test-webhook-secret';

import {
  stripUnreplacedPlaceholders,
  resolveSubjectPlaceholders,
} from '../apps/worker/src/services/smtp.service.ts';
import {
  AI_UNAVAILABLE_SUMMARY,
  isModelNotFoundError,
  personalizeUnavailableSummary,
} from '../apps/worker/src/services/gemini.service.ts';
import { inboundService } from '../apps/worker/src/services/inbound.service.ts';
import { supabaseDataService } from '../apps/worker/src/services/supabase.service.ts';
import { sanitizeDisplaySubject, isAiUnavailableSummary } from '../src/utils/sanitize.ts';
import { getDisplayCity } from '../src/components/targets/targets-helpers.ts';
import { app } from '../server.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readSrc(rel: string): string {
  return fs.readFileSync(path.resolve(repoRoot, rel), 'utf-8');
}

function collectSrcFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectSrcFiles(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

// --- Issue 1a: stored outbound subjects are stripped, not just the sent copy ---

test('1a. resolveSubjectPlaceholders replaces {{company_name}} and strips other tokens', () => {
  assert.strictEqual(
    resolveSubjectPlaceholders('Re: Reprise de matériel — {{company_name}}', 'PraderLosinger SA'),
    'Re: Reprise de matériel — PraderLosinger SA'
  );
  assert.strictEqual(
    resolveSubjectPlaceholders('Re: Reprise de matériel — {{company_name}}', null),
    'Re: Reprise de matériel'
  );
  assert.strictEqual(
    resolveSubjectPlaceholders('Bonjour {{ company_name }}, merci {{contractor_email}}', 'Müller Bau AG'),
    'Bonjour Müller Bau AG, merci'
  );
  assert.strictEqual(
    resolveSubjectPlaceholders('Achat de machines — Müller Bau AG', 'Müller Bau AG'),
    'Achat de machines — Müller Bau AG'
  );
  assert.strictEqual(stripUnreplacedPlaceholders('Re: {{company_name}}'), 'Re:');
});

test('1a. a manual reply stores the stripped subject in reply history and the outbound log', async () => {
  const lead = await supabaseDataService.createLead({
    company_name: 'Test Machines SA',
    canton: 'VD',
    sender_email: 'deal@test-machines.ch',
    raw_subject: 'CAT 320',
    raw_body: 'CAT 320 2021, 4200 heures, CHF 68000',
    intent: 'HOT_LEAD',
    lead_status: 'new',
    machinery_detected: [],
  });
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const authHeaders = { 'x-admin-token': 'test-admin-token' };
    const res = await fetch(`${base}/api/leads/${lead.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        subject: 'Re: Offre {{company_name}}',
        body: 'Bonjour {{company_name}}, merci pour votre retour.',
      }),
    });
    assert.strictEqual(res.status, 200);
    const data: any = await res.json();
    assert.ok(!String(data.lead.reply_history[0].subject).includes('{{'), 'stored reply subject must not keep a placeholder');
    assert.ok(
      String(data.lead.reply_history[0].subject).includes('Test Machines SA'),
      'stored reply subject keeps the company name'
    );
    const logs = await supabaseDataService.getOutboundLogs();
    const log = logs.find((l) => l.company_id === 'manual-reply');
    assert.ok(log, 'manual reply must be logged');
    assert.ok(!String(log!.subject).includes('{{'), 'stored log subject must not keep a placeholder');
  } finally {
    server.close();
  }
});

// --- Issue 1b: inbound replies carrying {{company_name}} are cleaned at storage ---

test('1b. an inbound reply to a pre-guard email stores a clean subject with the company name', async () => {
  const company = await supabaseDataService.addCompany({
    name: 'PraderLosinger SA',
    email: 'geneve@praderlosinger.ch',
    canton: 'VS',
    language: 'fr',
    phone: '+41 27 000 00 00',
    domain: 'praderlosinger.ch',
    industry: 'civil_engineering',
    last_contacted_at: null,
  });
  const result = await inboundService.processInboundMessage({
    senderEmail: 'geneve@praderlosinger.ch',
    rawSubject: 'Re: Reprise de matériel — {{company_name}}',
    rawBody: 'Bonjour, nous vendons notre Cat 323 (2019) pour CHF 72000.',
    messageId: '<msg-e2e-placeholder-1@praderlosinger.ch>',
    source: 'manual_test',
  });
  assert.ok(result.lead, 'the reply must create a lead');
  assert.ok(!String(result.lead!.raw_subject).includes('{{'), 'stored raw_subject must not contain a placeholder');
  assert.ok(
    String(result.lead!.raw_subject).includes('PraderLosinger SA'),
    `stored subject must name the company, got: ${result.lead!.raw_subject}`
  );
  assert.strictEqual(result.lead!.company_id, company.id);
});

// --- Issue 1c: display-side safety net ---

test('1c. display sanitiser never renders a literal {{...}} in Dossiers', () => {
  assert.strictEqual(
    sanitizeDisplaySubject('Re: Reprise — {{company_name}}', 'Walo Bertschinger AG'),
    'Re: Reprise — Walo Bertschinger AG'
  );
  assert.strictEqual(sanitizeDisplaySubject('Re: Reprise — {{company_name}}', null), 'Re: Reprise');
  assert.strictEqual(sanitizeDisplaySubject('Offre {{foo}} {{bar}}', 'X'), 'Offre');
  assert.strictEqual(sanitizeDisplaySubject('Sujet normal', 'X'), 'Sujet normal');
  assert.strictEqual(sanitizeDisplaySubject(null), '');
  assert.ok(isAiUnavailableSummary(AI_UNAVAILABLE_SUMMARY));
  assert.ok(isAiUnavailableSummary(personalizeUnavailableSummary(AI_UNAVAILABLE_SUMMARY, 'Jean', 'Müller Bau AG')));
  assert.ok(!isAiUnavailableSummary('Offre de matériel détectée (CAT 323).'));
});

// --- Issue 2: Gemini failure mode + re-analyse path ---

test('2. a deprecated-model 404 is a model-not-found error, not a retryable failure', () => {
  assert.ok(isModelNotFoundError(new Error('Model gemini-2.5-flash not found')));
  assert.ok(isModelNotFoundError(new Error('404 Not Found: Publisher Model `gemini-2.5-flash` was not found')));
  assert.ok(isModelNotFoundError(new Error('models/gemini-2.5-flash is not a valid model')));
  assert.ok(!isModelNotFoundError(new Error('Gemini request timed out after 20000ms')));
  assert.ok(!isModelNotFoundError(new Error('Resource exhausted: quota exceeded')));
});

test('2. re-analyse replaces the AI-unavailable fallback with a real triage', async () => {
  const lead = await supabaseDataService.createLead({
    company_name: 'Reanalyse SA',
    canton: 'ZH',
    sender_email: 'vente@reanalyse.ch',
    raw_subject: 'Re: Achat de machines',
    raw_body: 'Bonjour, nous vendons notre Cat 323 (2019) pour CHF 72000.',
    latest_reply_text: 'Bonjour, nous vendons notre Cat 323 (2019) pour CHF 72000.',
    intent: 'NEEDS_REVIEW',
    lead_status: 'new',
    machinery_detected: [],
    ai_summary: AI_UNAVAILABLE_SUMMARY,
    needs_review: true,
    is_review_inbox: true,
  });
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const authHeaders = { 'x-admin-token': 'test-admin-token' };
    const res = await fetch(`${base}/api/leads/${lead.id}/reanalyse`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.strictEqual(res.status, 200);
    const data: any = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(!String(data.lead.ai_summary).includes('indisponible'), 're-analysed summary must not be the fallback');
    assert.strictEqual(data.lead.intent, 'HOT_LEAD');
    assert.ok(Array.isArray(data.lead.machinery_detected) && data.lead.machinery_detected.length > 0);

    const missing = await fetch(`${base}/api/leads/does-not-exist/reanalyse`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.strictEqual(missing.status, 404);
  } finally {
    server.close();
  }
});

// --- Issue 4: empty access-code submit shows a required-field message ---

test('4. empty access-code submit is rejected client-side before any login request', () => {
  const appSrc = readSrc('src/App.tsx');
  const guardAt = appSrc.indexOf("Veuillez entrer le code d’accès");
  assert.ok(guardAt > 0, 'App must show a required-field message for an empty code');
  const fetchAt = appSrc.indexOf("fetch('/api/auth/login'");
  assert.ok(fetchAt > guardAt, 'the empty-code guard must run before the login request');
  assert.ok(
    appSrc.includes("if (!loginToken.trim())"),
    'the guard must trigger on an empty/blank code'
  );
});

// --- Issue 5: brand spelling is JimiScout everywhere ---

test('5. no user-visible "JimyScout" spelling remains in src or the server', () => {
  const files = [
    ...collectSrcFiles(path.resolve(repoRoot, 'src')),
    path.resolve(repoRoot, 'server.ts'),
  ];
  const offenders = files.filter((f) => fs.readFileSync(f, 'utf-8').includes('JimyScout'));
  assert.deepStrictEqual(offenders, [], 'JimyScout must be spelled JimiScout everywhere');
  const splash = readSrc('src/components/common/SplashScreen.tsx');
  assert.ok(splash.includes('alt="JimiScout"'), 'splash logo alt must read JimiScout');
  assert.ok(splash.includes('Ouverture de JimiScout'), 'splash aria-label must read JimiScout');
});

// --- Issue 3: Jimmy chat must not spin forever ---

test('3. Jimmy chat drawer aborts a hung request instead of spinning forever', () => {
  const modal = readSrc('src/components/jimmy/JimmyChatModal.tsx');
  assert.ok(modal.includes('AbortController'), 'chat must use an AbortController');
  assert.ok(modal.includes('60_000'), 'chat must abort after 60s');
  assert.ok(modal.includes('trop de temps'), 'an aborted chat must tell the user to retry');
  const fetchCount = (modal.match(/fetch\('\/api\/jimmy\/chat'/g) || []).length;
  assert.strictEqual(fetchCount, 1, 'the drawer must call /api/jimmy/chat exactly once per message');
});

// --- Issue 7: display city falls back to verified seats, not stored-data guesses ---

test('7. Walo shows Dietikon (verified legal seat), Käppeli shows Sargans', () => {
  const base: any = { canton: 'ZH', city: null };
  assert.strictEqual(getDisplayCity({ ...base, name: 'Walo Bertschinger AG' }), 'Dietikon');
  assert.strictEqual(
    getDisplayCity({ ...base, name: 'Käppeli Bau AG', canton: 'SG' }),
    'Sargans'
  );
  assert.strictEqual(
    getDisplayCity({ ...base, name: 'Unknown Bau AG' }),
    'Canton ZH',
    'a company with no stored city still falls back to its canton, never a guessed city'
  );
});

// --- Issue 8 (found live 2 Dec): re-analysis result must survive the next read ---
// Root cause: getLeads let the SQL row win the merge, but updateLead only
// wrote lead_status back to SQL — so a fresh ai_summary in the state file
// was clobbered by the stale fallback summary stored in SQL.

test('8. mergeSqlLead prefers the fresh local ai_summary and subject over a stale SQL row', async () => {
  const { mergeSqlLead } = await import('../apps/worker/src/services/supabase.service.ts');
  const local: any = {
    id: 'lead-1',
    company_name: 'Test Bau AG',
    canton: 'BE',
    sender_email: 'a@test.ch',
    raw_subject: 'Re: Reprise de matériel — Test Bau AG',
    raw_body: 'Yes we have a machine',
    ai_summary: "Le vendeur dispose d'une grosse machine à Berne au prix de 7000 euros.",
    intent: 'HOT_LEAD',
    match_score: 50,
    needs_review: true,
    received_at: '2026-12-02T00:00:00.000Z',
  };
  const staleRow: any = {
    id: 'lead-1',
    company_name: 'Test Bau AG',
    canton: 'BE',
    sender_email: 'a@test.ch',
    raw_subject: 'Re: Reprise de matériel — {{company_name}}',
    raw_body: 'Yes we have a machine',
    ai_summary: AI_UNAVAILABLE_SUMMARY,
    intent: 'HOT_LEAD',
    match_score: 85,
    needs_review: false,
    received_at: '2026-12-02T00:00:00.000Z',
  };
  const merged = mergeSqlLead(local, staleRow);
  assert.strictEqual(
    merged.ai_summary,
    local.ai_summary,
    'a fresh local summary must not be clobbered by the stale SQL fallback summary'
  );
  assert.strictEqual(
    merged.raw_subject,
    local.raw_subject,
    'a cleaned local subject must not be clobbered by the stale SQL subject'
  );
  assert.strictEqual(merged.match_score, 50, 're-analysis scores must survive the merge');
  assert.strictEqual(merged.needs_review, true);
  // And the other way round: when local has nothing, SQL still fills in.
  const mergedNoLocal = mergeSqlLead(undefined, staleRow);
  assert.strictEqual(mergedNoLocal.ai_summary, AI_UNAVAILABLE_SUMMARY);
  assert.ok(String(mergedNoLocal.raw_subject).includes('{{company_name}}'));
});

test('8b. updateLead persists a new ai_summary so a later getLeads still shows it', async () => {
  const lead = await supabaseDataService.createLead({
    company_id: null,
    company_name: 'Persist Bau AG',
    canton: 'BE',
    sender_email: 'persist@test.ch',
    raw_subject: 'Re: machine',
    raw_body: 'We have a machine for sale',
    latest_reply_text: 'We have a machine for sale',
    intent: 'HOT_LEAD',
    machinery_detected: [],
    contact_name: null,
    contact_phone: null,
    lead_status: 'new',
    ai_summary: AI_UNAVAILABLE_SUMMARY,
    match_score: 85,
    classification_confidence: 0.9,
    equipment_fit_score: 85,
    needs_review: true,
    message_id: '<persist-1@test.ch>',
    in_reply_to: null,
    references: [],
  } as any);
  const fresh = "Le vendeur propose une machine à Berne au prix de 7000 euros.";
  await supabaseDataService.updateLead(lead.id, { ai_summary: fresh } as any);
  const stored = (await supabaseDataService.getLeads()).find((l) => l.id === lead.id);
  assert.strictEqual(stored?.ai_summary, fresh, 'an updated summary must survive a fresh read');
});
