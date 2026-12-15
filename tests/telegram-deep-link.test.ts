import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLeadDeepLink,
  formatDealNotification,
  formatReplyNotification,
  resolveAppBaseUrl,
} from '../apps/worker/src/services/telegram.service.ts';

const RAILWAY = 'https://jimyscout-production.up.railway.app';

test('RAILWAY_PUBLIC_DOMAIN wins over stale APP_URL (old Vercel)', () => {
  const env = {
    RAILWAY_PUBLIC_DOMAIN: 'jimyscout-production.up.railway.app',
    APP_URL: 'https://jimy-scout.vercel.app',
    NEXT_PUBLIC_APP_URL: 'https://jimy-scout.vercel.app',
  } as NodeJS.ProcessEnv;
  assert.equal(resolveAppBaseUrl(env), RAILWAY);
  assert.equal(buildLeadDeepLink('lead-1', env), `${RAILWAY}/?tab=leads&leadId=lead-1`);
});

test('fallback is current Railway production, never Vercel', () => {
  assert.equal(resolveAppBaseUrl({} as NodeJS.ProcessEnv), RAILWAY);
  assert.equal(buildLeadDeepLink(undefined, {} as NodeJS.ProcessEnv), `${RAILWAY}/?tab=leads`);
});

test('APP_URL used when no Railway domain; scheme/trailing slash normalised', () => {
  assert.equal(
    resolveAppBaseUrl({ APP_URL: 'example.com/' } as NodeJS.ProcessEnv),
    'https://example.com'
  );
  assert.equal(
    resolveAppBaseUrl({ RAILWAY_PUBLIC_DOMAIN: 'https://x.up.railway.app/' } as NodeJS.ProcessEnv),
    'https://x.up.railway.app'
  );
});

test('deal alert link opens current app at the lead', () => {
  const text = formatDealNotification(
    {
      leadId: 'abc 123',
      companyName: 'Test SA',
      canton: 'VD',
      machinery: [],
      sellerEmail: 'a@b.ch',
      summary: 's',
    },
    { APP_URL: 'https://jimy-scout.vercel.app', RAILWAY_PUBLIC_DOMAIN: 'jimyscout-production.up.railway.app' } as NodeJS.ProcessEnv
  );
  assert.ok(text.includes(`href="${RAILWAY}/?tab=leads&amp;leadId=abc%20123"`), text);
  assert.ok(!text.includes('vercel.app'));
});

test('reply alerts (review + reply) carry the same deep link', () => {
  const env = { RAILWAY_PUBLIC_DOMAIN: 'jimyscout-production.up.railway.app' } as NodeJS.ProcessEnv;
  for (const kind of ['review', 'reply'] as const) {
    const text = formatReplyNotification(
      { kind, leadId: 'l1', companyName: 'Test SA', senderEmail: 'a@b.ch', summary: 's' },
      env
    );
    assert.ok(text.includes(`${RAILWAY}/?tab=leads&amp;leadId=l1`), text);
    assert.ok(!text.includes('vercel.app'));
  }
});
