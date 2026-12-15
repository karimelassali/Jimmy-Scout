import test from 'node:test';
import assert from 'node:assert/strict';

import { formatDailyBriefing } from '../apps/worker/src/services/agent-orchestrator.service.ts';

test('résumé: zeros day still shows the activity block honestly', () => {
  const text = formatDailyBriefing({
    hot: [],
    pending: 0,
    activeDossiers: 8,
    activity: { newReady24h: 0, sent24h: 0, eligibleQueue: 21, totalCompanies: 22 },
  });
  assert.equal(text, [
    '<b>Résumé de Jimy</b>',
    '',
    '🎯 0 dossiers avec un score de 70 ou plus',
    '⏳ 0 actions à valider',
    '📁 8 dossiers actifs',
    '',
    '🆕 0 nouvelles entreprises prêtes (24 h)',
    '✉️ 0 courriels envoyés (24 h)',
    '📬 21 entreprises en file d’attente · 22 au total',
    '',
    'Aucune affaire prioritaire aujourd’hui.',
  ].join('\n'));
});

test('résumé: active day shows new firms, sends, queue and hot deals', () => {
  const text = formatDailyBriefing({
    hot: [{ company_name: 'REA Génie Civil Sàrl', deal_score: 82 }],
    pending: 1,
    activeDossiers: 9,
    activity: { newReady24h: 8, sent24h: 15, eligibleQueue: 14, totalCompanies: 30 },
  });
  assert.match(text, /🎯 1 dossier avec un score de 70 ou plus/);
  assert.match(text, /⏳ 1 action à valider/);
  assert.match(text, /📁 9 dossiers actifs/);
  assert.match(text, /🆕 8 nouvelles entreprises prêtes \(24 h\)/);
  assert.match(text, /✉️ 15 courriels envoyés \(24 h\)/);
  assert.match(text, /📬 14 entreprises en file d’attente · 30 au total/);
  assert.match(text, /• REA Génie Civil Sàrl: 82\/100/);
  assert.doesNotMatch(text, /Aucune affaire prioritaire/);
});

test('résumé: singular forms for counts of one', () => {
  const text = formatDailyBriefing({
    hot: [],
    pending: 1,
    activeDossiers: 1,
    activity: { newReady24h: 1, sent24h: 1, eligibleQueue: 1, totalCompanies: 1 },
  });
  assert.match(text, /🆕 1 nouvelle entreprise prête \(24 h\)/);
  assert.match(text, /✉️ 1 courriel envoyé \(24 h\)/);
  assert.match(text, /📬 1 entreprise en file d’attente · 1 au total/);
  assert.match(text, /📁 1 dossier actif/);
});

test('résumé: unavailable counts are omitted, never shown as 0', () => {
  const text = formatDailyBriefing({
    hot: [],
    pending: 0,
    activeDossiers: 8,
    activity: { newReady24h: null, sent24h: undefined, eligibleQueue: null, totalCompanies: 22 },
  });
  assert.doesNotMatch(text, /🆕/);
  assert.doesNotMatch(text, /✉️/);
  assert.match(text, /📬 22 au total/);

  const bare = formatDailyBriefing({ hot: [], pending: 0, activeDossiers: 8 });
  assert.doesNotMatch(bare, /🆕|✉️|📬/);
  assert.match(bare, /Aucune affaire prioritaire aujourd’hui\./);
});
