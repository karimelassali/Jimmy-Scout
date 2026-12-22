import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMachineImages, sanitizeImageUrls, sanitizeOpportunity } from '../packages/types/src/enrichment.ts';
import {
  TelegramService, sanitizeOfferPhotoUrls, truncateTelegramCaption,
} from '../apps/worker/src/services/telegram.service.ts';

// Karim, 22 Dec 2026 22:58: "resend that telegram alert now make sure to
// add also the pictures of the offer everytime" + "pass also the imgs"
// (plural). Offer alerts carry the machine's real photos: one = sendPhoto,
// several = sendMediaGroup album (cap 5), none/failure = text, never lost.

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

/** Mock Telegram: records method+body; fails methods named in failMethods. */
function mockTelegram(failMethods: string[] = []) {
  const calls: Array<{ method: string; body: any }> = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const method = String(url).split('/').pop()!;
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    if (failMethods.includes(method)) {
      return { ok: false, json: async () => ({ ok: false, description: 'failed to get HTTP URL content' }) };
    }
    const result = method === 'sendMediaGroup'
      ? body.media.map((_: any, i: number) => ({ message_id: 500 + i }))
      : { message_id: 500 };
    return { ok: true, json: async () => ({ ok: true, result }) };
  }) as any;
  return calls;
}

const VETSCH = {
  company_name: 'Bauunternehmung Vetsch Klosters AG', canton: 'GR',
  machine: 'Mercedes-Benz Actros 4148', signal: 'for_sale',
  source_url: 'https://www.vetsch-klosters.ch/de/verkauf/4-achs-lastwagen-mercedes-benz-actros-4148',
  price_raw: 'Prix négociable',
};

test('single photo: sendPhoto with source + exact link in caption, both recipients', withTelegramEnv('111,222', async () => {
  const calls = mockTelegram();
  const res = await service.sendOpportunityAlert({
    ...VETSCH, image_urls: ['https://inter-cdn.com/images/1920/6816103/IMG_2629.jpg'],
  });
  assert.equal(res.success, true);
  assert.equal(res.photos, 1);
  assert.deepEqual(res.recipients, { attempted: 2, delivered: 2, failed: 0 });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.method === 'sendPhoto'));
  assert.match(calls[0].body.caption, /site du vendeur \(vetsch-klosters\.ch\)/);
  assert.match(calls[0].body.caption, /actros-4148/);
}));

test('several photos: sendMediaGroup album capped at 5, caption on first', withTelegramEnv('111', async () => {
  const calls = mockTelegram();
  const photos = Array.from({ length: 8 }, (_, i) => `https://x.ch/machine-${i}.jpg`);
  const res = await service.sendOpportunityAlert({ ...VETSCH, image_urls: photos });
  assert.equal(res.success, true);
  assert.equal(res.photos, 5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'sendMediaGroup');
  assert.equal(calls[0].body.media.length, 5);
  assert.match(calls[0].body.media[0].caption, /Nouvelle opportunité/);
  assert.equal(calls[0].body.media[1].caption, undefined);
}));

test('no image: plain text alert, as before', withTelegramEnv('111,222', async () => {
  const calls = mockTelegram();
  const res = await service.sendOpportunityAlert({ ...VETSCH });
  assert.equal(res.success, true);
  assert.equal(res.photos, 0);
  assert.ok(calls.every((c) => c.method === 'sendMessage'));
}));

test('photo send fails: text fallback per recipient, alert not lost', withTelegramEnv('111,222', async () => {
  const calls = mockTelegram(['sendPhoto', 'sendMediaGroup']);
  const res = await service.sendOpportunityAlert({
    ...VETSCH, image_urls: ['https://x.ch/a.jpg', 'https://x.ch/b.jpg'],
  });
  assert.equal(res.success, true);
  assert.equal(res.photos, 0);
  assert.deepEqual(res.recipients, { attempted: 2, delivered: 2, failed: 0 });
  assert.equal(calls.filter((c) => c.method === 'sendMediaGroup').length, 2);
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 2);
  assert.match((res.recipientErrors || []).join(' '), /photo failed.*text sent instead/);
}));

test('caption truncation keeps the link line and stays within 1024', () => {
  const long = `🔥 <b>Nouvelle opportunité</b>\n${'détails '.repeat(300)}\n<a href="https://x.ch/actros-4148">Voir la machine</a>`;
  const caption = truncateTelegramCaption(long);
  assert.ok(caption.length <= 1024);
  assert.match(caption, /actros-4148/);
  assert.equal(truncateTelegramCaption('court'), 'court');
});

test('photo URL sanitation: dedupe, cap, logos/icons dropped', () => {
  assert.deepEqual(
    sanitizeOfferPhotoUrls(['https://x.ch/a.jpg', 'https://x.ch/a.jpg', 'https://x.ch/logo.png', null, 'notaurl']),
    ['https://x.ch/a.jpg'],
  );
  assert.deepEqual(sanitizeImageUrls(['https://x.ch/a.jpg', 'https://x.ch/favicon.ico', 'https://x.ch/b']), ['https://x.ch/a.jpg']);
});

test('image extraction: og:image first, machine imgs, logos/pixels skipped', () => {
  const html = `
    <meta property="og:image" content="https://cdn.example/actros-main.jpg">
    <img src="/images/logo-vetsch.png" width="300">
    <img src="/images/actros-side.jpg" width="1200" alt="Actros 4148">
    <img src="https://cdn.example/actros-rear.jpg" width="1200">
    <img src="/images/tracking-pixel.gif" width="1" height="1">
    <img src="/images/icon-phone.png" width="24">`;
  const images = extractMachineImages(html, 'https://www.vetsch-klosters.ch/de/verkauf/actros');
  assert.equal(images[0], 'https://cdn.example/actros-main.jpg');
  assert.ok(images.includes('https://www.vetsch-klosters.ch/images/actros-side.jpg'));
  assert.ok(images.includes('https://cdn.example/actros-rear.jpg'));
  assert.ok(!images.some((u) => /logo|pixel|icon/.test(u)));
});

test('agent opportunity submission keeps image_urls (hunt path)', () => {
  const opp = sanitizeOpportunity({
    ...VETSCH,
    image_urls: ['https://x.ch/1.jpg', 'https://x.ch/2.jpg', 'https://x.ch/logo.png'],
  });
  assert.deepEqual(opp?.image_urls, ['https://x.ch/1.jpg', 'https://x.ch/2.jpg']);
  assert.equal(opp?.image_url, 'https://x.ch/1.jpg');
  const single = sanitizeOpportunity({ ...VETSCH, image_url: 'https://x.ch/only.jpg' });
  assert.deepEqual(single?.image_urls, ['https://x.ch/only.jpg']);
});

test('image extraction: lazyload data-src wins, contact portrait skipped (Vetsch page shape)', () => {
  const html = `
    <meta property="og:image" content="https://inter-cdn.com/images/0/6804496/4_achs_lastwagen.JPG">
    <img src="data:image/svg+xml,placeholder" data-src="https://cdn1.site-media.eu/images/800/6804496/4_achs_lastwagen.JPG">
    <img src="data:image/svg+xml,placeholder" data-src="https://cdn1.site-media.eu/images/1024/6907796/beatevetschschwarzweiss.jpg" data-collection-bind="kontakt-portrait">`;
  const images = extractMachineImages(html, 'https://www.vetsch-klosters.ch/de/verkauf/actros');
  assert.ok(images.some((u) => u.includes('4_achs_lastwagen')));
  assert.ok(!images.some((u) => u.includes('beate')));
});
