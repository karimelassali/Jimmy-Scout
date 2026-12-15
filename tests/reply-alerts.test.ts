import test from 'node:test';
import assert from 'node:assert/strict';

import { replyAlertKind } from '../apps/worker/src/services/inbound.service.ts';
import {
  formatReplyNotification,
  TelegramService,
} from '../apps/worker/src/services/telegram.service.ts';

const machine = [{ make_model: 'CAT 320', year: 2019, asking_price: 'CHF 85\'000' }] as any;

test('confirmed hot lead gets the full deal alert', () => {
  assert.equal(
    replyAlertKind({ intent: 'HOT_LEAD', needs_review: false, machinery_detected: machine }),
    'deal'
  );
});

test('vague hot lead (needs_review) gets a review alert, not silence', () => {
  // Karim's 15 Dec test: "hello i have machine for sale for 8000$"
  assert.equal(
    replyAlertKind({ intent: 'HOT_LEAD', needs_review: true, machinery_detected: [] }),
    'review'
  );
  assert.equal(
    replyAlertKind({ intent: 'HOT_LEAD', needs_review: false, machinery_detected: [] }),
    'review'
  );
});

test('ambiguous reply gets a review alert', () => {
  assert.equal(replyAlertKind({ intent: 'NEEDS_REVIEW', needs_review: true }), 'review');
});

test('human decline still alerts (every genuine reply)', () => {
  assert.equal(replyAlertKind({ intent: 'NOT_INTERESTED' }), 'reply');
});

test('noise stays silent: opt-out, auto-reply, irrelevant, unknown', () => {
  for (const intent of ['UNSUBSCRIBE', 'OUT_OF_OFFICE', 'IRRELEVANT', 'WHATEVER', undefined]) {
    assert.equal(replyAlertKind({ intent }), 'none', String(intent));
  }
});

test('review alert format carries company, sender, summary, price', () => {
  const text = formatReplyNotification({
    kind: 'review',
    companyName: 'Gobat Génie Civil SA',
    canton: 'JU',
    senderEmail: 'fifakarim52@gmail.com',
    summary: 'Le vendeur propose une machine pour 8000$.',
    intent: 'HOT_LEAD',
    machinery: machine,
  });
  assert.match(text, /RÉPONSE À VÉRIFIER/);
  assert.match(text, /Gobat Génie Civil SA \(JU\)/);
  assert.match(text, /fifakarim52@gmail\.com/);
  assert.match(text, /CAT 320/);
  assert.match(text, /85(&#39;|')000/);
  assert.match(text, /8000\$/);
});

test('reply alert format is lighter and escapes HTML', () => {
  const text = formatReplyNotification({
    kind: 'reply',
    companyName: 'A <b>B</b> SA',
    senderEmail: 'info@example.ch',
    summary: 'Pas de machines <script>alert(1)</script> pour le moment.',
    intent: 'NOT_INTERESTED',
  });
  assert.match(text, /NOUVELLE RÉPONSE/);
  assert.doesNotMatch(text, /<script>/);
  assert.doesNotMatch(text, /<b>B<\/b>/);
});

test('sendReplyNotification goes to every recipient', async () => {
  const saved = {
    stub: process.env.JIMISCOUT_STUB_EXTERNAL,
    token: process.env.TELEGRAM_BOT_TOKEN,
    chatId: process.env.TELEGRAM_CLIENT_CHAT_ID,
    fetch: globalThis.fetch,
  };
  delete process.env.JIMISCOUT_STUB_EXTERNAL;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CLIENT_CHAT_ID = '111,222';
  const calls: string[] = [];
  globalThis.fetch = (async (_url: string, init: any) => {
    calls.push(String(JSON.parse(init.body).chat_id));
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
  }) as any;
  try {
    const result = await new TelegramService().sendReplyNotification({
      kind: 'review',
      companyName: 'Test SA',
      senderEmail: 'info@test.ch',
      summary: 'Réponse vague.',
    });
    assert.equal(result.success, true);
    assert.deepEqual(calls, ['111', '222']);
    assert.equal(result.recipients?.delivered, 2);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.stub === undefined) delete process.env.JIMISCOUT_STUB_EXTERNAL;
    else process.env.JIMISCOUT_STUB_EXTERNAL = saved.stub;
    if (saved.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = saved.token;
    if (saved.chatId === undefined) delete process.env.TELEGRAM_CLIENT_CHAT_ID;
    else process.env.TELEGRAM_CLIENT_CHAT_ID = saved.chatId;
  }
});
