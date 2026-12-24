import test from 'node:test';
import assert from 'node:assert';
import {
  JIMMY_UI_KNOWLEDGE,
  resolveChatFallbackNavigate,
} from '../apps/worker/src/services/gemini.service.ts';

test('Jimmy AI knowledge covers the new 4-tab UI and features', () => {
  for (const term of [
    'Accueil', 'Entreprises', 'Affaires', 'Plus',
    'Appeler', 'Itinéraire', 'triée par pertinence', 'Enrichir', 'Fiche entreprise', 'Pertinence', 'Dossiers (n)', 'Radar (n)', 'Calculatrice', "Tester l'alerte", 'Exporter CSV', 'Bonjour Mimo', 'Rappels du jour',
    'Parc machines', 'Radar des occasions', 'Vu / Contacté / Ignorer',
    'Calculatrice de profit', 'prix DEMANDÉS',
    'portail vendeur', 'Proposez votre machine en 60 secondes',
    'Chasse Monty', 'Recherche interne', 'EN PAUSE',
    'résumé Telegram quotidien continue même si Jimmy est en pause',
    'décideur', 'horaires', 'JimiScout',
  ]) {
    assert.ok(JIMMY_UI_KNOWLEDGE.includes(term), `knowledge missing: ${term}`);
  }
  // No stale claim that the old layout is current.
  assert.ok(!/7 onglets|sept onglets/.test(JIMMY_UI_KNOWLEDGE));
  assert.ok(JIMMY_UI_KNOWLEDGE.includes('4 onglets'));
});

test('Jimmy chat fallback navigation knows new pages', () => {
  assert.strictEqual(resolveChatFallbackNavigate('ouvre les affaires'), 'affaires');
  assert.strictEqual(resolveChatFallbackNavigate('montre-moi le radar des occasions'), 'affaires');
  assert.strictEqual(resolveChatFallbackNavigate('ouvre les entreprises'), 'targets');
  assert.strictEqual(resolveChatFallbackNavigate('affiche le portail vendeur'), 'portal');
  assert.strictEqual(resolveChatFallbackNavigate('va dans plus'), 'plus');
  assert.strictEqual(resolveChatFallbackNavigate('bonjour, test'), undefined);
});
