import test from 'node:test';
import assert from 'node:assert/strict';

// Monty ↔ Jimmy Agent API (spec 15 Dec 2026, §10 acceptance items).
// Pure-logic tests with injected deps, plus HTTP-level auth scoping against
// the real Express app in in-memory mode. No network: evidence/Zefix are
// stubbed, and the HTTP tests only hit briefing/check/auth paths.

process.env.MONTY_AGENT_TOKEN = 'test-agent-token';

import {
  AgentCandidate,
  AgentSnapshot,
  IdempotencyStore,
  agentAuthStatus,
  buildBriefing,
  checkCandidates,
  normalizeCompanyName,
  normalizeDomain,
  submitCandidates,
  submitWithIdempotency,
} from '../apps/worker/src/services/agent-api.service.ts';
import { emailAppearsInHtml } from '../apps/worker/src/services/company-discovery.service.ts';
import { app } from '../server.ts';

const NOW = new Date('2026-12-16T06:00:00Z');

function company(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'co-1',
    name: 'Terrassement Exemple SA',
    canton: 'VD',
    language: 'fr',
    email: 'info@exemple.ch',
    domain: 'exemple.ch',
    website: 'https://exemple.ch',
    unsubscribed: false,
    last_contacted_at: null,
    created_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function snapshot(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    settings: {
      is_active: true,
      discovery_active: true,
      outreach_active: false,
      discovery_daily_limit: 25,
      discovery_keywords: ['entreprise de terrassement', 'Tiefbauunternehmen', 'genio civile'],
      selected_cantons: ['VD', 'ZH', 'TI'],
    },
    companies: [],
    suppressions: [],
    discoveryRecords: [],
    contactHistory: {},
    ...overrides,
  };
}

function candidate(overrides: Partial<AgentCandidate> = {}): AgentCandidate {
  return {
    name: 'Nouvelle Terrassement SA',
    canton: 'VD',
    city: 'Lausanne',
    website: 'https://nouvelle-terrassement.ch',
    email: 'info@nouvelle-terrassement.ch',
    evidence: {
      source_url: 'https://nouvelle-terrassement.ch/contact',
      email_seen_on_source: true,
      found_via: 'places_search',
      query: 'entreprise de terrassement Lausanne',
    },
    ...overrides,
  };
}

function stubDeps(overrides: Record<string, unknown> = {}) {
  const calls = { addCompany: [] as any[], records: [] as any[], audits: [] as any[] };
  const deps: any = {
    verifyEvidence: async (_url: string, email: string) => ({
      found: true,
      evidenceUrl: 'https://nouvelle-terrassement.ch/contact',
      text: `Entreprise de terrassement et génie civil. Contact: ${email}`,
    }),
    verifyZefix: async () => true,
    addCompany: async (c: any) => {
      calls.addCompany.push(c);
      return company({ id: `co-new-${calls.addCompany.length}`, ...c });
    },
    addDiscoveryRecord: async (r: any) => {
      calls.records.push(r);
      return { id: `rec-${calls.records.length}`, discovered_at: NOW.toISOString(), ...r };
    },
    audit: async (action: string, details: string) => {
      calls.audits.push({ action, details });
    },
    ...overrides,
  };
  return { deps, calls };
}

// --- normalisation ---------------------------------------------------------

test('normalisation: domain, legal suffixes, accents', () => {
  assert.equal(normalizeDomain('https://www.Exemple.ch/contact'), 'exemple.ch');
  assert.equal(normalizeDomain('info@exemple.ch'), 'exemple.ch');
  assert.equal(normalizeCompanyName('Terrassement Exemple SA'), 'terrassement exemple');
  assert.equal(normalizeCompanyName('Müller Bau GmbH'), 'muller bau');
  assert.equal(normalizeCompanyName('Société Générale Sàrl'), 'societe generale');
});

test('emailAppearsInHtml finds plain and obfuscated emails only', () => {
  assert.equal(emailAppearsInHtml('<a href="mailto:info@exemple.ch">mail</a>', 'info@exemple.ch'), true);
  assert.equal(emailAppearsInHtml('info [at] exemple [dot] ch', 'info@exemple.ch'), true);
  assert.equal(emailAppearsInHtml('contact@autre.ch', 'info@exemple.ch'), false);
});

// --- briefing --------------------------------------------------------------

test('briefing: targets, quota, avoid list, outreach paused', () => {
  const snap = snapshot({
    companies: [company(), company({ id: 'co-2', email: 'a@zh.ch', domain: 'zh.ch', canton: 'ZH' })],
    suppressions: [
      { id: 's1', domain: 'optout.ch', reason: 'unsubscribe_reply', source: 'test', created_at: NOW.toISOString() } as any,
    ],
    discoveryRecords: [
      {
        id: 'r1', source: 'monty_agent', source_id: 'm1', company_name: 'X SA', canton: 'VD',
        status: 'ready', confidence: 0.9, reason: 'ok', query: 'q',
        discovered_at: '2026-12-16T05:00:00Z',
      } as any,
      {
        id: 'r2', source: 'foursquare', source_id: 'f1', company_name: 'Casino', canton: 'VD',
        status: 'rejected', confidence: 0.1, reason: 'Off-field activity', query: 'q',
        discovered_at: '2026-12-15T05:00:00Z',
      } as any,
    ],
  });
  const briefing = buildBriefing(snap, NOW);
  assert.equal(briefing.discovery_enabled, true);
  assert.equal(briefing.outreach_paused, true);
  assert.deepEqual(briefing.quota, { daily_limit: 25, accepted_today: 1, remaining_today: 24 });
  assert.equal(briefing.targets.reduce((sum, t) => sum + t.wanted, 0), 24);
  // TI has no coverage, so it is targeted first; keywords match canton language.
  assert.equal(briefing.targets[0].canton, 'TI');
  assert.equal(briefing.targets[0].language, 'it');
  assert.deepEqual(briefing.avoid.suppressed_domains, ['optout.ch']);
  assert.deepEqual(briefing.avoid.recent_rejection_reasons, ['Off-field activity']);
  assert.match(briefing.run_id, /^run_2026-12-16_\d{4}$/);
});

test('briefing: quota full or discovery off means no targets', () => {
  const full = buildBriefing(
    snapshot({
      settings: { ...snapshot().settings, discovery_daily_limit: 1 },
      discoveryRecords: [
        {
          id: 'r1', source: 'monty_agent', source_id: 'm1', company_name: 'X SA', canton: 'VD',
          status: 'ready', confidence: 0.9, reason: 'ok', query: 'q',
          discovered_at: '2026-12-16T05:00:00Z',
        } as any,
      ],
    }),
    NOW
  );
  assert.equal(full.quota.remaining_today, 0);
  assert.deepEqual(full.targets, []);

  const off = buildBriefing(
    snapshot({ settings: { ...snapshot().settings, discovery_active: false } }),
    NOW
  );
  assert.equal(off.discovery_enabled, false);
  assert.deepEqual(off.targets, []);

  // Master switch off + outreach paused still hunts: filling the queue
  // while nothing sends is the whole point of the agent workflow.
  const paused = buildBriefing(
    snapshot({ settings: { ...snapshot().settings, is_active: false, outreach_active: false } }),
    NOW
  );
  assert.equal(paused.discovery_enabled, true);
  assert.equal(paused.outreach_paused, true);
  assert.ok(paused.targets.length > 0);
});

// --- check -----------------------------------------------------------------

test('check: in_queue, already_contacted + cooldown date, suppressed wins, new', () => {
  const snap = snapshot({
    companies: [
      company(),
      company({
        id: 'co-2', name: 'Contactee SA', email: 'info@contactee.ch', domain: 'contactee.ch',
        last_contacted_at: '2026-12-01T09:00:00Z',
      }),
      company({
        id: 'co-3', name: 'Optout SA', email: 'info@optout.ch', domain: 'optout.ch',
        last_contacted_at: '2026-12-10T09:00:00Z',
      }),
    ],
    suppressions: [
      { id: 's1', domain: 'optout.ch', reason: 'unsubscribe_reply', source: 'test', created_at: NOW.toISOString() } as any,
    ],
  });
  const results = checkCandidates(
    [
      candidate({ name: 'Terrassement Exemple', email: 'autre@exemple.ch', domain: 'exemple.ch' }),
      candidate({ name: 'Contactee SA', email: 'info@contactee.ch', domain: 'contactee.ch' }),
      candidate({ name: 'Optout SA', email: 'info@optout.ch', domain: 'optout.ch' }),
      candidate(),
    ],
    snap,
    NOW
  );
  assert.equal(results[0].verdict, 'in_queue');
  assert.equal(results[1].verdict, 'already_contacted');
  assert.equal(results[1].last_contacted_at, '2026-12-01T09:00:00Z');
  assert.equal(results[1].cooldown_until, '2026-12-31T09:00:00.000Z');
  // Suppressed beats already-contacted.
  assert.equal(results[2].verdict, 'suppressed');
  assert.equal(results[2].reason, 'unsubscribe_reply');
  assert.equal(results[3].verdict, 'new');
});

test('check: deleted-company contact history still cools down', () => {
  const snap = snapshot({ contactHistory: { 'info@gone.ch': '2026-12-05T09:00:00Z' } });
  const [result] = checkCandidates(
    [candidate({ name: 'Gone SA', email: 'info@gone.ch', domain: 'gone.ch' })],
    snap,
    NOW
  );
  assert.equal(result.verdict, 'cooldown');
  assert.equal(result.cooldown_until, '2027-01-04T09:00:00.000Z');
});

test('check: rejected_before, duplicate_in_batch, and writes nothing', () => {
  const snap = snapshot({
    discoveryRecords: [
      {
        id: 'r1', source: 'monty_agent', source_id: 'm1', company_name: 'Fantome SA', canton: 'VD',
        email: 'info@fantome.ch', website: 'https://fantome.ch', status: 'rejected',
        confidence: 0.3, reason: 'not_in_zefix: No active matching entity.', query: 'q',
        discovered_at: '2026-12-10T05:00:00Z',
      } as any,
      {
        // Fixable rejection (quota) must not permanently block a retry.
        id: 'r2', source: 'monty_agent', source_id: 'm2', company_name: 'Retry SA', canton: 'VD',
        email: 'info@retry.ch', website: 'https://retry.ch', status: 'rejected',
        confidence: 0.9, reason: 'quota_reached: Daily limit reached.', query: 'q',
        discovered_at: '2026-12-15T05:00:00Z',
      } as any,
    ],
  });
  const before = JSON.stringify(snap);
  const results = checkCandidates(
    [
      candidate({ name: 'Fantome SA', email: 'info@fantome.ch', domain: 'fantome.ch' }),
      candidate({ name: 'Retry SA', email: 'info@retry.ch', domain: 'retry.ch' }),
      candidate(),
      candidate({ name: 'Nouvelle Terrassement', email: 'contact@nouvelle-terrassement.ch' }),
    ],
    snap,
    NOW
  );
  assert.equal(results[0].verdict, 'rejected_before');
  assert.equal(results[1].verdict, 'new');
  assert.equal(results[2].verdict, 'new');
  assert.equal(results[3].verdict, 'duplicate_in_batch');
  assert.equal(JSON.stringify(snap), before, 'check must write nothing');
});

// --- submit ----------------------------------------------------------------

test('submit: accept path stores company + ready record, audit-logged', async () => {
  const { deps, calls } = stubDeps();
  const response = await submitCandidates('run_test', [candidate()], snapshot(), deps, NOW);
  assert.equal(response.accepted, 1);
  assert.equal(response.results[0].verdict, 'accepted');
  assert.equal(response.results[0].status, 'ready');
  assert.equal(response.quota.remaining_today, 24);
  assert.equal(calls.addCompany.length, 1);
  assert.equal(calls.addCompany[0].source, 'monty_agent');
  assert.equal(calls.addCompany[0].verified_email, true);
  assert.equal(calls.addCompany[0].email_source_url, 'https://nouvelle-terrassement.ch/contact');
  assert.equal(calls.records[0].source, 'monty_agent');
  assert.equal(calls.records[0].status, 'ready');
  assert.equal(calls.audits.length, 1);
});

test('submit: email not on evidence page is rejected, quota untouched', async () => {
  const { deps, calls } = stubDeps({
    verifyEvidence: async () => ({ found: false, evidenceUrl: null, text: 'Terrassement' }),
  });
  const response = await submitCandidates('run_test', [candidate()], snapshot(), deps, NOW);
  assert.equal(response.accepted, 0);
  assert.equal(response.results[0].reason, 'email_not_on_evidence_page');
  assert.equal(response.quota.accepted_today, 0);
  assert.equal(response.quota.remaining_today, 25);
  assert.equal(calls.addCompany.length, 0);
  assert.equal(calls.records[0].status, 'rejected');
});

test('submit: suppressed and duplicate rejections', async () => {
  const snap = snapshot({
    companies: [company()],
    suppressions: [
      { id: 's1', domain: 'optout.ch', reason: 'unsubscribe_reply', source: 'test', created_at: NOW.toISOString() } as any,
    ],
  });
  const { deps, calls } = stubDeps();
  const response = await submitCandidates(
    'run_test',
    [
      candidate({ name: 'Optout SA', email: 'info@optout.ch', domain: 'optout.ch' }),
      candidate({ name: 'Terrassement Exemple SA', email: 'info@exemple.ch', domain: 'exemple.ch' }),
    ],
    snap,
    deps,
    NOW
  );
  assert.deepEqual(response.results.map((r) => r.reason), ['suppressed', 'duplicate']);
  assert.equal(calls.addCompany.length, 0);
  assert.equal(response.quota.remaining_today, 25);
});

test('submit: already-contacted, missing email, invalid canton', async () => {
  const snap = snapshot({
    companies: [company({ last_contacted_at: '2026-12-10T09:00:00Z' })],
  });
  const { deps } = stubDeps();
  const response = await submitCandidates(
    'run_test',
    [
      candidate({ name: 'Terrassement Exemple SA', email: 'info@exemple.ch', domain: 'exemple.ch' }),
      candidate({ name: 'Sans Email SA', email: null, domain: 'sans-email.ch' }),
      candidate({ name: 'Canton Faux SA', canton: 'XX', email: 'info@faux.ch', domain: 'faux.ch' }),
    ],
    snap,
    deps,
    NOW
  );
  assert.deepEqual(
    response.results.map((r) => r.reason),
    ['already_contacted', 'missing_email', 'invalid_canton']
  );
});

test('submit: Zefix and relevance rejections', async () => {
  const noZefix = stubDeps({ verifyZefix: async () => false });
  const r1 = await submitCandidates('run_test', [candidate()], snapshot(), noZefix.deps, NOW);
  assert.equal(r1.results[0].reason, 'not_in_zefix');

  const irrelevant = stubDeps({
    verifyEvidence: async (_url: string, email: string) => ({
      found: true,
      evidenceUrl: 'https://nouvelle-terrassement.ch/contact',
      text: `Rideaux et décoration. ${email}`,
    }),
  });
  const r2 = await submitCandidates(
    'run_test',
    [candidate({ name: 'Rideaux SA' })],
    snapshot(),
    irrelevant.deps,
    NOW
  );
  assert.equal(r2.results[0].reason, 'irrelevant');
});

test('submit: quota_reached only after gates, rejections do not consume quota', async () => {
  const snap = snapshot({
    settings: { ...snapshot().settings, discovery_daily_limit: 1 },
  });
  const { deps, calls } = stubDeps();
  const response = await submitCandidates(
    'run_test',
    [
      candidate(),
      candidate({
        name: 'Deuxieme Terrassement SA',
        email: 'info@deuxieme.ch',
        domain: 'deuxieme.ch',
        website: 'https://deuxieme.ch',
        evidence: { source_url: 'https://deuxieme.ch/contact', query: 'q' },
      }),
    ],
    snap,
    deps,
    NOW
  );
  assert.equal(response.results[0].verdict, 'accepted');
  assert.equal(response.results[1].reason, 'quota_reached');
  assert.equal(response.quota.accepted_today, 1);
  assert.equal(response.quota.remaining_today, 0);
  assert.equal(calls.addCompany.length, 1);
});

test('submit: same batch twice — idempotency replay, and dedupe after restart', async () => {
  const store = new IdempotencyStore();
  const first = stubDeps();
  const snap = snapshot();
  const runOnce = (deps: any, s: AgentSnapshot) => () =>
    submitCandidates('run_test', [candidate()], s, deps, NOW);

  const a = await submitWithIdempotency(store, 'run_test:1', runOnce(first.deps, snap));
  const b = await submitWithIdempotency(store, 'run_test:1', runOnce(first.deps, snap));
  assert.equal(a.replayed, false);
  assert.equal(b.replayed, true);
  assert.deepEqual(b.response, a.response);
  assert.equal(first.calls.addCompany.length, 1, 'replay must not re-add');

  // After a restart (empty idempotency store) the duplicate gate still
  // prevents a double-add because the company now exists.
  const second = stubDeps();
  const snapAfter = snapshot({
    companies: [company({ name: 'Nouvelle Terrassement SA', email: 'info@nouvelle-terrassement.ch', domain: 'nouvelle-terrassement.ch' })],
  });
  const c = await submitCandidates('run_test2', [candidate()], snapAfter, second.deps, NOW);
  assert.equal(c.results[0].reason, 'duplicate');
  assert.equal(second.calls.addCompany.length, 0);
});

// --- auth ------------------------------------------------------------------

test('agentAuthStatus: bearer only, unset token is not_configured', () => {
  assert.equal(agentAuthStatus('Bearer secret', 'secret'), 'ok');
  assert.equal(agentAuthStatus('Bearer wrong', 'secret'), 'unauthorized');
  assert.equal(agentAuthStatus('secret', 'secret'), 'unauthorized');
  assert.equal(agentAuthStatus(undefined, 'secret'), 'unauthorized');
  assert.equal(agentAuthStatus('Bearer secret', ''), 'not_configured');
  assert.equal(agentAuthStatus('Bearer secret', undefined), 'not_configured');
});

test('HTTP: agent token works on /api/agent/* and nowhere else', async () => {
  const server = app.listen(0);
  try {
    const address: any = server.address();
    const base = `http://127.0.0.1:${address.port}`;
    const agentHeaders = { Authorization: 'Bearer test-agent-token' };

    const briefing = await fetch(`${base}/api/agent/briefing`, { headers: agentHeaders });
    assert.equal(briefing.status, 200);
    const briefingBody: any = await briefing.json();
    assert.ok(briefingBody.run_id);
    assert.ok(briefingBody.quota);

    const noToken = await fetch(`${base}/api/agent/briefing`);
    assert.equal(noToken.status, 401);

    // The agent token must NOT authenticate admin routes.
    const settings = await fetch(`${base}/api/settings`, { headers: agentHeaders });
    assert.equal(settings.status, 401);
    const deleteCompany = await fetch(`${base}/api/companies/some-id`, {
      method: 'DELETE',
      headers: agentHeaders,
    });
    assert.equal(deleteCompany.status, 401);

    // Check endpoint over HTTP (dry run against in-memory state).
    const check = await fetch(`${base}/api/agent/candidates/check`, {
      method: 'POST',
      headers: { ...agentHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: 'run_http', candidates: [candidate()] }),
    });
    assert.equal(check.status, 200);
    const checkBody: any = await check.json();
    assert.equal(checkBody.results[0].verdict, 'new');

    // Unconfigured token: 503, never open.
    const saved = process.env.MONTY_AGENT_TOKEN;
    delete process.env.MONTY_AGENT_TOKEN;
    try {
      const unconfigured = await fetch(`${base}/api/agent/briefing`, { headers: agentHeaders });
      assert.equal(unconfigured.status, 503);
      const body: any = await unconfigured.json();
      assert.equal(body.error, 'agent_not_configured');
    } finally {
      process.env.MONTY_AGENT_TOKEN = saved;
    }
  } finally {
    server.close();
  }
});
