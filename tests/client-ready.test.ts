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
process.env.JIMISCOUT_ADMIN_TOKEN = 'test-admin-secret-token-2026';
process.env.WEBHOOK_SECRET = 'test-webhook-secret-2026';

import { GEMINI_MODEL_CHAIN, getConfiguredModels } from '../apps/worker/src/services/gemini.service.ts';
import { outboundScheduler } from '../apps/worker/src/services/outbound-scheduler.service.ts';
import { supabaseDataService } from '../apps/worker/src/services/supabase.service.ts';
import { app } from '../server.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('1. Gemini model chain uses a real current model and no deprecated one', () => {
  // gemini-3.8-flash is the current stable Flash model (Google model list,
  // Dec 2026). gemini-2.5-flash is deprecated — Google auto-routes it to
  // gemini-3.5-flash-lite, so naming it only adds a confusing redirect.
  assert.strictEqual(GEMINI_MODEL_CHAIN[0], 'gemini-3.8-flash');
  assert.ok(!GEMINI_MODEL_CHAIN.includes('gemini-2.5-flash' as never));
  assert.ok(GEMINI_MODEL_CHAIN.includes('gemini-3.5-flash-lite' as never));
  assert.deepStrictEqual(getConfiguredModels(), [...GEMINI_MODEL_CHAIN]);

  const prev = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = 'gemini-4-hydrogen';
  try {
    assert.strictEqual(getConfiguredModels()[0], 'gemini-4-hydrogen');
  } finally {
    if (prev === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prev;
  }
});

test('2. Seed data is paused, placeholder-only, and has correct seat cantons', () => {
  const seed = fs.readFileSync(path.resolve(__dirname, '../supabase/seed.sql'), 'utf-8');
  // Agent must never start on first apply.
  assert.match(seed, /is_active,\s*\n[\s\S]*?\)\s*VALUES\s*\(\s*false,/);
  // No placeholder person/phone may ship as if real.
  assert.ok(!seed.includes('Jamal'), 'seed must not name Jamal as the sender');
  assert.ok(!seed.includes('+41 79 123 45 67'), 'seed must not use the placeholder phone');
  assert.ok(seed.includes("'[CLIENT NAME]'"));
  assert.ok(seed.includes("'[CLIENT PHONE]'"));
  // Legal-seat cantons: Käppeli in Sargans (SG), Walo HQ in Dietikon (ZH).
  assert.match(seed, /\('Käppeli Bau AG', 'kaeppeli\.ch', 'SG'/);
  assert.match(seed, /\('Walo Bertschinger AG', 'walo\.ch', 'ZH', 'de', 'walo@walo\.ch'/);
});

test('3. In local dev with no token configured, admin routes stay open (old behaviour)', async () => {
  const prevToken = process.env.JIMISCOUT_ADMIN_TOKEN;
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.JIMISCOUT_ADMIN_TOKEN;
  process.env.NODE_ENV = 'development';
  const server = app.listen(0);
  try {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const res = await fetch(`http://127.0.0.1:${port}/api/settings`);
    assert.strictEqual(res.status, 200);
  } finally {
    server.close();
    if (prevToken !== undefined) process.env.JIMISCOUT_ADMIN_TOKEN = prevToken;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test('4. In production with no token configured, admin routes are refused, not open', async () => {
  const prevToken = process.env.JIMISCOUT_ADMIN_TOKEN;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevRailway = process.env.RAILWAY_ENVIRONMENT;
  delete process.env.JIMISCOUT_ADMIN_TOKEN;
  process.env.NODE_ENV = 'production';
  const server = app.listen(0);
  try {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const settingsRes = await fetch(`${baseUrl}/api/settings`);
    assert.strictEqual(settingsRes.status, 401, 'admin data must be refused without a token');

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'anything' }),
    });
    assert.strictEqual(loginRes.status, 503, 'login must not succeed with no token configured');

    const sessionRes = await fetch(`${baseUrl}/api/auth/session`);
    const session = (await sessionRes.json()) as { authRequired: boolean; authenticated: boolean };
    assert.strictEqual(session.authRequired, true);
    assert.strictEqual(session.authenticated, false);
  } finally {
    server.close();
    if (prevToken !== undefined) process.env.JIMISCOUT_ADMIN_TOKEN = prevToken;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevRailway === undefined) delete process.env.RAILWAY_ENVIRONMENT;
    else process.env.RAILWAY_ENVIRONMENT = prevRailway;
  }
});

test('5. No hardcoded Infomaniak password in worker env config and no chat ID / deprecated model in GUIDE', () => {
  const envTs = fs.readFileSync(
    path.resolve(__dirname, '../apps/worker/src/config/env.ts'),
    'utf-8'
  );
  assert.ok(!envTs.includes('Thisforinfomaniak'), 'env.ts must not contain hardcoded password');

  const guide = fs.readFileSync(path.resolve(__dirname, '../GUIDE.md'), 'utf-8');
  assert.ok(!guide.includes('6815209178'), 'GUIDE.md must not hardcode Telegram chat ID');
  assert.ok(!guide.includes('gemini-2.5-flash'), 'GUIDE.md must not reference deprecated gemini-2.5-flash');
  assert.ok(guide.includes('7 tabs'), 'GUIDE.md must document 7 tabs');
});

test('6. Outbound scheduler refuses to send when sender identity still holds placeholders', async () => {
  supabaseDataService.resetForTests();
  try {
    await supabaseDataService.updateSettings({
      is_active: true,
      outreach_active: true,
      selected_cantons: ['ZH'],
      sender_name: '[CLIENT NAME]',
      sender_phone: '[CLIENT PHONE]',
      sender_email: 'info@jimyexport.ch',
    });
    await supabaseDataService.addCompany({
      name: 'Test Bau AG',
      email: 'info@test-bau.ch',
      verified_email: true,
      canton: 'ZH',
      language: 'de',
      domain: 'test-bau.ch',
      industry: 'tiefbau',
    });

    const stepRes = await outboundScheduler.executeStep({
      referenceDate: new Date('2026-07-15T08:00:00Z'),
    });
    assert.strictEqual(stepRes.status, 'paused');
    assert.strictEqual((await supabaseDataService.getOutboundLogs()).length, 0);
  } finally {
    supabaseDataService.resetForTests();
  }
});

test('7. Malformed Cookie returns 401 (not 500), HTTPS login sets Secure cookie, sql-migration includes discovery, and RAILWAY_PROJECT_ID / VERCEL refuse unconfigured token', async () => {
  const prevToken = process.env.JIMISCOUT_ADMIN_TOKEN;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevRailwayEnv = process.env.RAILWAY_ENVIRONMENT;
  const prevRailwayProj = process.env.RAILWAY_PROJECT_ID;
  const prevVercel = process.env.VERCEL;

  const server = app.listen(0);
  try {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Malformed percent encoding in Cookie must return 401, never 500
    const badCookieRes = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: 'jimiscout_session=%E0%A4%A' },
    });
    assert.strictEqual(badCookieRes.status, 401);

    // Login over forwarded HTTPS sets Secure cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ token: prevToken }),
    });
    assert.strictEqual(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('; Secure'), 'HTTPS login must set Secure cookie flag');

    // SQL migration endpoint returns all 3 migrations including discovery_records
    const sqlRes = await fetch(`${baseUrl}/api/sql-migration`, {
      headers: { 'x-admin-token': prevToken || '' },
    });
    assert.strictEqual(sqlRes.status, 200);
    const sqlPayload = (await sqlRes.json()) as { sql: string };
    assert.ok(sqlPayload.sql.includes('CREATE TABLE IF NOT EXISTS discovery_records'));

    // RAILWAY_PROJECT_ID or VERCEL=1 with no token must refuse /api/settings
    delete process.env.JIMISCOUT_ADMIN_TOKEN;
    delete process.env.NODE_ENV;
    delete process.env.RAILWAY_ENVIRONMENT;

    process.env.RAILWAY_PROJECT_ID = 'proj-123';
    const projRes = await fetch(`${baseUrl}/api/settings`);
    assert.strictEqual(projRes.status, 401);
    delete process.env.RAILWAY_PROJECT_ID;

    process.env.VERCEL = '1';
    const vercelRes = await fetch(`${baseUrl}/api/settings`);
    assert.strictEqual(vercelRes.status, 401);
  } finally {
    server.close();
    if (prevToken === undefined) delete process.env.JIMISCOUT_ADMIN_TOKEN;
    else process.env.JIMISCOUT_ADMIN_TOKEN = prevToken;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevRailwayEnv === undefined) delete process.env.RAILWAY_ENVIRONMENT;
    else process.env.RAILWAY_ENVIRONMENT = prevRailwayEnv;
    if (prevRailwayProj === undefined) delete process.env.RAILWAY_PROJECT_ID;
    else process.env.RAILWAY_PROJECT_ID = prevRailwayProj;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});
