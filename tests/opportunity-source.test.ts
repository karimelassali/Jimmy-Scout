import test from 'node:test';
import assert from 'node:assert/strict';
import { findMachineDetailUrl } from '../packages/types/src/enrichment.ts';
import {
  formatDealNotification, formatOpportunityAlert, formatReplyNotification,
} from '../apps/worker/src/services/telegram.service.ts';

// Karim, 22 Dec 2026: Jimmy's Telegram alerts came from different sources
// (seller's own site / seller portal / e-mail reply) with nothing saying
// which, and the Vetsch alert linked the general sale index instead of
// the Actros 4148's own page.
test('sale index resolves to the exact machine page (Vetsch Actros case)', () => {
  const index = `<a href="/de/verkauf/4-achs-lastwagen-mercedes-benz-actros-4148">Mercedes-Benz Actros 4148</a>
    <a href="/de/verkauf/bagger">Bagger</a>
    <a href="https://other.example/actros-4148">Mercedes Actros 4148</a>`;
  assert.equal(
    findMachineDetailUrl(index, 'https://www.vetsch-klosters.ch/de/verkauf-vermietung', 'Mercedes-Benz', 'Actros 4148'),
    'https://www.vetsch-klosters.ch/de/verkauf/4-achs-lastwagen-mercedes-benz-actros-4148',
  );
  // No anchor names the machine: unknown stays unknown, caller keeps index.
  assert.equal(
    findMachineDetailUrl('<a href="/de/verkauf">Verkauf</a>', 'https://x.ch/verkauf-vermietung', 'Hitachi', 'ZX35U'),
    null,
  );
  // Brand alone is not enough when the model is known.
  assert.equal(
    findMachineDetailUrl('<a href="/verkauf/hitachi-zx210">Hitachi ZX210</a>', 'https://x.ch/occasionen', 'Hitachi', 'ZX35U'),
    null,
  );
});

test('every Telegram alert names its source in plain words', () => {
  const opp = formatOpportunityAlert({
    company_name: 'Bauunternehmung Vetsch', canton: 'GR',
    machine: 'Mercedes-Benz Actros 4148', signal: 'for_sale',
    source_url: 'https://www.vetsch-klosters.ch/de/verkauf/4-achs-lastwagen-mercedes-benz-actros-4148',
    price_raw: null,
  });
  assert.match(opp, /Source :<\/b> site du vendeur \(vetsch-klosters\.ch\)/);
  assert.match(opp, /Voir la machine sur le site du vendeur/);
  assert.match(opp, /actros-4148/);

  const reply = formatReplyNotification({
    kind: 'reply', companyName: 'Exemple SA', senderEmail: 'a@exemple.ch', summary: 'Bonjour',
  });
  assert.match(reply, /Source :<\/b> réponse e-mail/);

  const deal = formatDealNotification({
    companyName: 'Exemple SA', canton: 'VD', machinery: [],
    sellerEmail: 'a@exemple.ch', summary: 'Pelle à vendre',
  });
  assert.match(deal, /Source :<\/b> réponse e-mail/);
});
