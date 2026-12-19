import test from 'node:test';
import assert from 'node:assert/strict';

// Company logos (19 Dec 2026): fetched companies show their real logo in
// Targets, click expands it, every scraping path supplies it, and the
// companies already fetched get theirs via backfill. These tests cover the
// pure pieces: extraction from site HTML, URL validation, the UI source
// fallback chain, and the agent-API submit storing the logo.

import {
  extractLogoUrl,
  logoSourceWebsite,
  normalizeLogoUrl,
} from '../apps/worker/src/services/company-logo.ts';
import {
  getCompanyInitials,
  getCompanyLogoSources,
} from '../src/components/targets/targets-helpers.ts';
import {
  buildBriefing,
  submitCandidates,
} from '../apps/worker/src/services/agent-api.service.ts';

test('extractLogoUrl prefers the declared logo img over favicon and og:image', () => {
  const html = `
    <head>
      <link rel="icon" sizes="32x32" href="/favicon-32.png">
      <meta property="og:image" content="https://exemple.ch/hero-chantier.jpg">
    </head>
    <header><img class="site-logo" src="/assets/logo-exemple.svg" alt="Exemple"></header>`;
  assert.equal(
    extractLogoUrl(html, 'https://exemple.ch/contact'),
    'https://exemple.ch/assets/logo-exemple.svg'
  );
});

test('extractLogoUrl uses JSON-LD logo and apple-touch-icon', () => {
  assert.equal(
    extractLogoUrl(
      '<script type="application/ld+json">{"@type":"Organization","logo":"https://exemple.ch/logo.png"}</script>',
      'https://exemple.ch/'
    ),
    'https://exemple.ch/logo.png'
  );
  assert.equal(
    extractLogoUrl(
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="icon" href="/favicon.ico">',
      'https://exemple.ch/'
    ),
    'https://exemple.ch/apple-touch-icon.png'
  );
});

test('extractLogoUrl rejects social badges, pixels and hero photos', () => {
  const html = `
    <img class="logo" src="/img/facebook-logo.png" width="32" height="32">
    <img src="/pixel.gif" width="1" height="1">
    <meta property="og:image" content="https://exemple.ch/photo-equipe.jpg">`;
  assert.equal(extractLogoUrl(html, 'https://exemple.ch/'), null);
});

test('normalizeLogoUrl only allows absolute http(s) image-ish URLs', () => {
  assert.equal(normalizeLogoUrl('https://exemple.ch/logo.png'), 'https://exemple.ch/logo.png');
  assert.equal(normalizeLogoUrl('/logo.png', 'https://exemple.ch/contact'), 'https://exemple.ch/logo.png');
  assert.equal(normalizeLogoUrl('javascript:alert(1)'), null);
  assert.equal(normalizeLogoUrl('data:image/png;base64,AAAA'), null);
  assert.equal(normalizeLogoUrl('https://user:pass@exemple.ch/logo.png'), null);
  assert.equal(normalizeLogoUrl('not a url'), null);
  assert.equal(normalizeLogoUrl(null), null);
});

test('logoSourceWebsite never scrapes a generic mailbox provider', () => {
  assert.equal(
    logoSourceWebsite({ website: 'exemple.ch', email: 'info@gmail.com' }),
    'https://exemple.ch'
  );
  assert.equal(logoSourceWebsite({ email: 'info@exemple.ch' }), 'https://exemple.ch');
  assert.equal(logoSourceWebsite({ email: 'info@gmail.com' }), null);
  assert.equal(logoSourceWebsite({}), null);
});

test('UI logo sources: stored logo first, favicon stand-in, initials last', () => {
  const base: any = {
    id: '1', name: 'Terrassement Exemple SA', canton: 'VD', language: 'fr',
    email: 'info@exemple.ch', website: 'https://exemple.ch',
    unsubscribed: false, created_at: '2026-12-01T00:00:00Z',
  };
  assert.deepEqual(getCompanyLogoSources({ ...base, logo_url: 'https://exemple.ch/logo.png' }), [
    'https://exemple.ch/logo.png',
    'https://www.google.com/s2/favicons?domain=exemple.ch&sz=256',
  ]);
  // Existing company, backfill not landed yet: favicon stand-in shows now.
  assert.deepEqual(getCompanyLogoSources(base), [
    'https://www.google.com/s2/favicons?domain=exemple.ch&sz=256',
  ]);
  assert.deepEqual(
    getCompanyLogoSources({ ...base, website: null, email: 'info@gmail.com' }),
    []
  );
  assert.equal(getCompanyInitials('Terrassement Exemple SA'), 'TE');
  assert.equal(getCompanyInitials('Implenia Schweiz AG'), 'IS');
});

function snapshot(): any {
  return {
    settings: {
      is_active: true, discovery_active: true, outreach_active: false,
      discovery_daily_limit: 25,
      discovery_keywords: ['entreprise de terrassement'],
      selected_cantons: ['VD'],
    },
    companies: [], suppressions: [], discoveryRecords: [], contactHistory: {},
  };
}

test('briefing asks Monty to submit logo_url', () => {
  const briefing = buildBriefing(snapshot(), new Date('2026-12-19T06:00:00Z'));
  assert.equal(briefing.rules.logo_url_requested, true);
});

test('agent submit stores Monty logo, else Jimmy evidence-page logo', async () => {
  const added: any[] = [];
  const deps: any = {
    verifyEvidence: async (_url: string, email: string) => ({
      found: true,
      evidenceUrl: 'https://nouvelle.ch/contact',
      text: `Entreprise de terrassement et génie civil. ${email}`,
      logoUrl: 'https://nouvelle.ch/evidence-logo.png',
    }),
    verifyZefix: async () => true,
    addCompany: async (c: any) => {
      added.push(c);
      return { id: `co-${added.length}`, unsubscribed: false, created_at: '2026-12-19T00:00:00Z', ...c };
    },
    addDiscoveryRecord: async (r: any) => ({ id: 'rec', discovered_at: '2026-12-19T00:00:00Z', ...r }),
    audit: async () => {},
  };
  const candidate = (overrides: any = {}): any => ({
    name: 'Nouvelle Terrassement SA', canton: 'VD', city: 'Lausanne',
    website: 'https://nouvelle.ch', email: 'info@nouvelle.ch',
    evidence: { source_url: 'https://nouvelle.ch/contact' },
    ...overrides,
  });

  const withLogo = await submitCandidates(
    'run_test_logo', [candidate({ logo_url: 'https://nouvelle.ch/monty-logo.svg' })],
    snapshot(), deps, new Date('2026-12-19T06:00:00Z')
  );
  assert.equal(withLogo.accepted, 1);
  assert.equal(added[0].logo_url, 'https://nouvelle.ch/monty-logo.svg');

  const withoutLogo = await submitCandidates(
    'run_test_logo2', [candidate({ name: 'Autre Terrassement SA', email: 'info@autre.ch', website: 'https://autre.ch' })],
    snapshot(), deps, new Date('2026-12-19T06:00:00Z')
  );
  assert.equal(withoutLogo.accepted, 1);
  assert.equal(added[1].logo_url, 'https://nouvelle.ch/evidence-logo.png');

  const badLogo = await submitCandidates(
    'run_test_logo3', [candidate({ name: 'Troisieme Terrassement SA', email: 'info@trois.ch', website: 'https://trois.ch', logo_url: 'javascript:alert(1)' })],
    snapshot(), deps, new Date('2026-12-19T06:00:00Z')
  );
  assert.equal(badLogo.accepted, 1);
  assert.equal(added[2].logo_url, 'https://nouvelle.ch/evidence-logo.png');
});

test('platform/directory marks are not company logos (GAMMA + Vaud, 19 Dec 2026)', () => {
  // Wix default favicon and local.ch directory logo must never be stored.
  assert.equal(
    extractLogoUrl(
      '<link rel="icon" href="https://static.parastorage.com/client/pfavico.ico">',
      'https://www.gamma-bau.ch/'
    ),
    null
  );
  assert.equal(
    extractLogoUrl(
      '<img class="logo" src="https://www.local.ch/img/local_logo_48x48.svg">',
      'https://yellow.local.ch/d/abc'
    ),
    null
  );
  // A directory listing is not the firm's site: scrape its email domain.
  assert.equal(
    logoSourceWebsite({
      website: 'https://yellow.local.ch/d/abc',
      domain: 'yellow.local.ch',
      email: 'contact@vauddetartrage.com',
    }),
    'https://vauddetartrage.com'
  );
});
