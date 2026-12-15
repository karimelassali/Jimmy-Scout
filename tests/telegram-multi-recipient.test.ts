import test from 'node:test';
import assert from 'node:assert/strict';

import { parseTelegramChatIds, TelegramService } from '../apps/worker/src/services/telegram.service.ts';

const service = new TelegramService();

function withTelegramEnv(chatIds: string, fn: () => Promise<void>) {
  return async () => {
    const saved = {
      stub: process.env.JIMISCOUT_STUB_EXTERNAL,
      token: process.env.TELEGRAM_BOT_TOKEN,
      chatId: process.env.TELEGRAM_CLIENT_CHAT_ID,
      fetch: globalThis.fetch,
    };
    delete process.env.JIMISCOUT_STUB_EXTERNAL;
    process.env.TELEGRAM_BOT_TOKEN = 'test-token';
    process.env.TELEGRAM_CLIENT_CHAT_ID = chatIds;
    try {
      await fn();
    } finally {
      globalThis.fetch = saved.fetch;
      if (saved.stub === undefined) delete process.env.JIMISCOUT_STUB_EXTERNAL;
      else process.env.JIMISCOUT_STUB_EXTERNAL = saved.stub;
      if (saved.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = saved.token;
      if (saved.chatId === undefined) delete process.env.TELEGRAM_CLIENT_CHAT_ID;
      else process.env.TELEGRAM_CLIENT_CHAT_ID = saved.chatId;
    }
  };
}

/** Mock fetch: succeeds except for chat IDs in `failFor`; records chat_ids hit. */
function mockFetch(failFor: string[] = []) {
  const calls: string[] = [];
  globalThis.fetch = (async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push(String(body.chat_id));
    if (failFor.includes(String(body.chat_id))) {
      return { ok: false, json: async () => ({ ok: false, description: 'chat not found' }) };
    }
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 100 + calls.length } }) };
  }) as any;
  return calls;
}

test('parse: single ID unchanged', () => {
  assert.deepEqual(parseTelegramChatIds('123456'), ['123456']);
  assert.deepEqual(parseTelegramChatIds(' 123456 '), ['123456']);
  assert.deepEqual(parseTelegramChatIds(''), []);
  assert.deepEqual(parseTelegramChatIds(undefined), []);
});

test('parse: multi with spaces, empties and dupes', () => {
  assert.deepEqual(parseTelegramChatIds('111, 222 ,111,, 333,'), ['111', '222', '333']);
});

test('sendText: single recipient behaves as before', withTelegramEnv('111', async () => {
  const calls = mockFetch();
  const res = await service.sendText('hello');
  assert.equal(res.success, true);
  assert.deepEqual(calls, ['111']);
  assert.deepEqual(res.recipients, { attempted: 1, delivered: 1, failed: 0 });
}));

test('sendText: sends to every configured recipient', withTelegramEnv('111,222', async () => {
  const calls = mockFetch();
  const res = await service.sendText('hello');
  assert.equal(res.success, true);
  assert.deepEqual(calls, ['111', '222']);
  assert.deepEqual(res.recipients, { attempted: 2, delivered: 2, failed: 0 });
}));

test('sendText: partial failure still succeeds, error masked by position', withTelegramEnv('111,222', async () => {
  const calls = mockFetch(['222']);
  const res = await service.sendText('hello');
  assert.equal(res.success, true);
  assert.deepEqual(calls, ['111', '222']);
  assert.deepEqual(res.recipients, { attempted: 2, delivered: 1, failed: 1 });
  assert.equal(res.recipientErrors?.length, 1);
  assert.match(res.recipientErrors![0], /^recipient 2: chat not found$/);
  assert.ok(!JSON.stringify(res).includes('222'));
}));

test('sendText: all recipients failing is a failure', withTelegramEnv('111,222', async () => {
  mockFetch(['111', '222']);
  const res = await service.sendText('hello');
  assert.equal(res.success, false);
  assert.deepEqual(res.recipients, { attempted: 2, delivered: 0, failed: 2 });
  assert.match(res.error!, /recipient 1/);
  assert.match(res.error!, /recipient 2/);
}));

test('sendDealNotification: sends to every configured recipient', withTelegramEnv('111, 222', async () => {
  const calls = mockFetch();
  const res = await service.sendDealNotification({
    companyName: 'Test SA',
    canton: 'VD',
    machinery: [],
    sellerEmail: 'info@test.example',
    summary: 'test',
  });
  assert.equal(res.success, true);
  assert.deepEqual(calls, ['111', '222']);
}));

test('verifyBot: reports recipient count, never chat IDs', withTelegramEnv('111,222,222', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ ok: true, result: { username: 'Jimy_scout_bot' } }),
  })) as any;
  const res = await service.verifyBot();
  assert.equal(res.connected, true);
  assert.equal(res.recipientCount, 2);
  assert.ok(!JSON.stringify(res).includes('111'));
}));
