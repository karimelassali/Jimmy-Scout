import test from 'node:test';
import assert from 'node:assert/strict';

// Resend is the primary mail path in production (Railway blocks outbound
// SMTP). The Resend env vars are set in tests/setup.ts, which runs before
// any test file's imports (config is evaluated at import time, so setting
// them here would be too late).

import { smtpService, sendViaResend } from '../apps/worker/src/services/smtp.service.ts';

function mockFetch(status: number, body: any) {
  const calls: Array<{ url: string; init: any }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as any;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test('Resend: sendViaResend posts to api.resend.com with the right from/to/subject', async () => {
  const mocked = mockFetch(200, { id: 'resend-msg-1' });
  try {
    const result = await sendViaResend(
      { to: 'seller@example.ch', subject: 'Test {{company_name}}', text: 'Bonjour' },
      'Mokhtar - JIMY EXPORT'
    );
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.messageId, 'resend-msg-1');
    assert.strictEqual(mocked.calls.length, 1);
    assert.strictEqual(mocked.calls[0].url, 'https://api.resend.com/emails');
    const sent = JSON.parse(mocked.calls[0].init.body);
    assert.strictEqual(sent.from, 'Mokhtar - JIMY EXPORT <info@jimyexport.ch>');
    assert.deepStrictEqual(sent.to, ['seller@example.ch']);
    // Placeholders are stripped before the mail ever leaves the service.
    assert.strictEqual(sent.subject, 'Test');
    assert.strictEqual(sent.reply_to, 'info@jimyexport.ch');
    assert.ok(String(mocked.calls[0].init.headers.Authorization).startsWith('Bearer re_'));
  } finally {
    mocked.restore();
  }
});

test('Resend: a Resend API error returns success:false with the API message', async () => {
  const mocked = mockFetch(401, { message: 'Invalid API key' });
  try {
    const result = await sendViaResend(
      { to: 'seller@example.ch', subject: 'Test', text: 'Bonjour' },
      'Mokhtar - JIMY EXPORT'
    );
    assert.strictEqual(result.success, false);
    assert.match(result.error || '', /Invalid API key/);
  } finally {
    mocked.restore();
  }
});

test('Resend: sendMail uses Resend first and never touches SMTP when it succeeds', async () => {
  // sendMail's stub shortcut must be off for this call, then restored.
  process.env.JIMISCOUT_STUB_EXTERNAL = 'false';
  const mocked = mockFetch(200, { id: 'resend-msg-2' });
  try {
    const result = await smtpService.sendMail({
      to: 'seller@example.ch',
      subject: 'Achat machine',
      text: 'Bonjour, nous achetons.',
      fromName: 'Mokhtar - JIMY EXPORT',
    });
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.messageId, 'resend-msg-2');
    assert.strictEqual(result.deliveryStatus, 'accepted');
    assert.strictEqual(mocked.calls.length, 1);
  } finally {
    mocked.restore();
    process.env.JIMISCOUT_STUB_EXTERNAL = 'true';
  }
});
