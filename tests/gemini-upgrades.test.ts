import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSwissPhone, telHref, extractSwissPhones, parseOpeningHours,
  openingHoursLabel, extractFleetFromText, sanitizeFleet, sanitizeGallery,
  extractContactsFromText, detectSignal, machineMarkedSold, unsoldFleet,
  sanitizeOpportunity, prospectScore, profitCalculation,
  marketComparison, validCoordinates, dueCallbacks,
} from '../packages/types/src/enrichment.ts';
import { buildBriefing, checkCandidates } from '../apps/worker/src/services/agent-api.service.ts';

test('swiss phone normalization', () => {
  assert.equal(normalizeSwissPhone('079 123 45 67'), '+41 79 123 45 67');
  assert.equal(normalizeSwissPhone('+41 (0)44 555 01 02'), null); // trunk 0 in intl form rejected, not guessed
  assert.equal(normalizeSwissPhone('0041 44 555 01 02'), '+41 44 555 01 02');
  assert.equal(normalizeSwissPhone('12345'), null);
  assert.equal(telHref('0791234567'), 'tel:+41791234567');
  assert.deepEqual(extractSwissPhones('<a href="tel:+41445550102">x</a> Tél 079 123 45 67'), ['+41 79 123 45 67', '+41 44 555 01 02']);
});
test('opening hours parse + label', () => {
  const h = parseOpeningHours(['Mo-Fr 08:00-12:00', 'Mo-Fr 13:30-17:30', 'Sa 09:00-12:00']);
  assert.ok(h); assert.equal(h!.weekly.mon.length, 2);
  // 2026-12-21 is Monday; 09:00 UTC = 10:00 Zurich
  assert.match(openingHoursLabel(h, new Date('2026-12-21T09:00:00Z'))!, /Ouvert maintenant/);
  assert.match(openingHoursLabel(h, new Date('2026-12-20T09:00:00Z'))!, /Ouvre demain/); // Sunday
  assert.equal(openingHoursLabel(null), null);
  const ld = parseOpeningHours({ openingHoursSpecification: { dayOfWeek: 'https://schema.org/Monday', opens: '07:30', closes: '17:00' } });
  assert.equal(ld!.weekly.mon[0].open, '07:30');
});
test('fleet extraction deterministic, unknown stays unknown', () => {
  const fleet = extractFleetFromText('Unser Maschinenpark: Caterpillar 320, Komatsu PC210, Kubota KX057 und ein Volvo A30 Dumper.', 'https://x.ch/maschinenpark');
  assert.ok(fleet.some((f) => f.brand === 'Caterpillar' && f.model === '320'));
  assert.ok(fleet.some((f) => f.brand === 'Komatsu'));
  assert.ok(fleet.every((f) => f.status === 'shown_on_website' && f.source_url));
  assert.equal(extractFleetFromText('Wir bauen Häuser.', 'https://x.ch').length, 0);
  assert.equal(sanitizeFleet([{ brand: 'CAT', model: '320' }, { brand: 'cat', model: '320' }]).length, 1);
});
test('gallery filters logos/stock', () => {
  const g = sanitizeGallery(['https://x.ch/logo.png', 'https://x.ch/bagger-320.jpg', 'https://stock.x/a.jpg']);
  assert.deepEqual(g.map((i) => i.url), ['https://x.ch/bagger-320.jpg']);
});
test('contacts extraction roles', () => {
  const c = extractContactsFromText('Geschäftsführer: Hans Muster. Werkstattleiter Peter Beispiel leitet die Werkstatt.', 'https://x.ch/team');
  assert.ok(c.some((x) => x.name === 'Hans Muster'));
  assert.ok(c.every((x) => x.email === null)); // never invented
});
test('signal detection', () => {
  assert.equal(detectSignal('Maschinenverkauf Occasionen'), 'for_sale');
  assert.equal(detectSignal('Betriebsauflösung'), 'liquidation');
  assert.equal(detectSignal('Wir bauen'), null);
});
test('radar never surfaces a machine stamped sold (RUBAG Hitachi case)', () => {
  // Shape of RUBAG's Dec 2026 occasion flyer: Hitachi ZX35U, VERKAUFT/VENDU.
  const flyer = 'HITACHI Minibagger Baujahr 2009 ZX35U Betr.-Std. ca. 3’400 h Gewicht 3’520 kg VERKAUFT / VENDU POWERTILT Nettopreis Fr. 19’990.– '
    + 'YANMAR Minibagger ViO50 Baujahr 2022 Betr.-Std. ca. 1’000 h Nettopreis Fr. 50’990.–';
  assert.equal(machineMarkedSold(flyer, 'Hitachi', 'ZX35U'), true);
  assert.equal(machineMarkedSold(flyer, 'Yanmar', 'ViO50'), false);
  const fleet = extractFleetFromText(flyer, 'https://rubag.ch/occasionen');
  const unsold = unsoldFleet(flyer, fleet);
  assert.ok(!unsold.some((f) => f.brand === 'Hitachi'));
  assert.ok(unsold.some((f) => f.brand === 'Yanmar'));
  // Agent submissions carrying a sold stamp are refused server-side.
  assert.equal(sanitizeOpportunity({ machine: 'Hitachi ZX35U', company_name: 'RUBAG', source_url: 'https://rubag.ch/occasionen', evidence: 'ZX35U VERKAUFT / VENDU' }), null);
  assert.ok(sanitizeOpportunity({ machine: 'Yanmar ViO50', company_name: 'RUBAG', source_url: 'https://rubag.ch/occasionen', evidence: 'ViO50 Nettopreis Fr. 50’990' }));
});
test('score transparent + calculator + market', () => {
  const company: any = { id: '1', name: 'X AG', canton: 'ZH', language: 'de', email: 'info@x.ch', verified_email: true,
    phone: '+41 44 555 01 02', unsubscribed: false, created_at: '', fleet: [{ brand: 'CAT', model: '320', status: 'shown_on_website' }] };
  const s = prospectScore(company, []);
  assert.ok(s.score >= 26 && s.reasons.length >= 3);
  const calc = profitCalculation({ purchase_chf: 40000, transport_chf: 3000, repairs_chf: 2000, export_chf: 1000, resale_chf: 60000 });
  assert.equal(calc.net_profit_chf, 14000);
  const cmp = marketComparison([
    { id: '1', brand: 'Kubota', model: 'KX057', asking_price_chf: 30000, created_at: '' },
    { id: '2', brand: 'Kubota', model: 'KX057', asking_price_chf: 34000, created_at: '' },
  ], 'Kubota', 'KX057');
  assert.equal(cmp.median_chf, 32000);
  assert.equal(validCoordinates(47.37, 8.54)?.latitude, 47.37);
  assert.equal(validCoordinates(48.85, 2.35), null); // Paris rejected
});
test('due callbacks', () => {
  const companies: any = [{ id: '1', name: 'X', call_logs: [{ id: 'a', outcome: 'callback', callback_at: '2026-12-20T08:00:00Z', called_at: '' }] }];
  assert.equal(dueCallbacks(companies, new Date('2026-12-20T09:00:00Z')).length, 1);
});
const snapshot = (over: any = {}) => ({
  settings: { is_active: false, discovery_active: true, agent_discovery_active: true, outreach_active: false, discovery_daily_limit: 25, discovery_keywords: ['Tiefbau'], selected_cantons: ['ZH'] },
  companies: [], suppressions: [], discoveryRecords: [], contactHistory: {}, ...over,
});
test('briefing uses agent flag independently + requests new fields', () => {
  const off = buildBriefing(snapshot({ settings: { ...snapshot().settings, agent_discovery_active: false, discovery_active: true } }) as any);
  assert.equal(off.discovery_enabled, false);
  const on = buildBriefing(snapshot() as any);
  assert.equal(on.rules.fleet_requested, true);
  assert.equal(on.rules.phone_requested, true);
});
test('corrected-name retry after not_in_zefix is new, same name still blocked', () => {
  const record = { id: 'r1', source: 'monty_agent', source_id: 'x', company_name: 'Grundund Tiefbau AG', canton: 'SO',
    website: 'https://grund-tiefbau.ch', email: 'info@grund-tiefbau.ch', status: 'rejected', confidence: 0,
    reason: 'not_in_zefix: no match', query: 'q', discovered_at: new Date().toISOString() };
  const snap = snapshot({ discoveryRecords: [record] }) as any;
  const corrected = checkCandidates([{ name: 'Grund- und Tiefbau AG', canton: 'SO', email: 'info@grund-tiefbau.ch', website: 'https://grund-tiefbau.ch' }], snap);
  assert.equal(corrected[0].verdict, 'new');
  const same = checkCandidates([{ name: 'Grundund Tiefbau AG', canton: 'SO', email: 'info@grund-tiefbau.ch' }], snap);
  assert.equal(same[0].verdict, 'rejected_before');
});
