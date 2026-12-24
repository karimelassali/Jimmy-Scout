import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AgentOrchestratorService,
  formatDailyBriefing,
} from '../apps/worker/src/services/agent-orchestrator.service.ts';
import { supabaseDataService } from '../apps/worker/src/services/supabase.service.ts';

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

const TICK_AT = new Date('2026-12-24T08:00:00.000Z'); // 09:00 Europe/Zurich

async function configureOrchestrator(input: {
  isActive: boolean;
  dailyBriefing: 'off' | 'approval' | 'auto';
  followUps?: 'off' | 'approval' | 'auto';
  qualification?: 'off' | 'approval' | 'auto';
}) {
  supabaseDataService.resetForTests();
  await supabaseDataService.updateSettings({
    is_active: input.isActive,
    outreach_active: false,
    daily_briefing_hour: 7,
    feature_controls: {
      deal_scoring: 'auto',
      follow_ups: input.followUps ?? 'approval',
      qualification: input.qualification ?? 'approval',
      price_comparison: 'auto',
      watchlists: 'auto',
      daily_briefing: input.dailyBriefing,
      negotiation: 'approval',
      seller_intelligence: 'auto',
    },
  });
}

async function createDueEmailActions(includeQualification = true) {
  const followUp = await supabaseDataService.createAgentAction({
    type: 'follow_up_1',
    status: 'scheduled',
    company_id: 'company-follow-up',
    recipient_email: 'follow-up@example.ch',
    title: 'Premier suivi · Example SA',
    reason: 'Test',
    rule: 'Test',
    payload: { language: 'fr', companyName: 'Example SA' },
    scheduled_for: '2026-12-24T07:00:00.000Z',
  });
  const qualification = includeQualification ? await supabaseDataService.createAgentAction({
    type: 'qualification_reply',
    status: 'scheduled',
    lead_id: 'lead-qualification',
    recipient_email: 'qualification@example.ch',
    title: 'Demander les informations manquantes',
    reason: 'Test',
    rule: 'Test',
    payload: { subject: 'Question', body: 'Bonjour' },
    scheduled_for: '2026-12-24T07:01:00.000Z',
  }) : null;
  return { followUp, qualification };
}

test('résumé: master off + auto sends once and leaves every email action untouched', async () => {
  await configureOrchestrator({ isActive: false, dailyBriefing: 'auto', followUps: 'auto', qualification: 'auto' });
  const emailActions = await createDueEmailActions();
  const orchestrator = new AgentOrchestratorService();

  await orchestrator.tick(TICK_AT);
  await orchestrator.tick(TICK_AT);

  const actions = await supabaseDataService.getAgentActions();
  const briefings = actions.filter((action) => action.type === 'daily_briefing');
  assert.equal(briefings.length, 1, 'once-per-day dedupe must hold while master is off');
  assert.equal(briefings[0].payload.date, '2026-12-24');
  assert.equal(briefings[0].status, 'completed');
  for (const original of Object.values(emailActions).filter((action) => action !== null)) {
    const current = actions.find((action) => action.id === original.id);
    assert.equal(current?.status, 'scheduled');
    assert.equal(current?.error ?? null, null);
  }
  assert.equal((await supabaseDataService.getOutboundLogs()).length, 0);
});

test('résumé: master off + approval stays pending until approved, then sends', async () => {
  await configureOrchestrator({ isActive: false, dailyBriefing: 'approval' });
  const orchestrator = new AgentOrchestratorService();

  await orchestrator.tick(TICK_AT);
  await orchestrator.tick(TICK_AT);

  let briefings = (await supabaseDataService.getAgentActions())
    .filter((action) => action.type === 'daily_briefing');
  assert.equal(briefings.length, 1);
  assert.equal(briefings[0].status, 'pending_approval');

  await supabaseDataService.updateAgentAction(briefings[0].id, {
    status: 'scheduled',
    payload: { ...briefings[0].payload, approvedByUser: true },
  });
  await orchestrator.tick(TICK_AT);

  briefings = (await supabaseDataService.getAgentActions())
    .filter((action) => action.type === 'daily_briefing');
  assert.equal(briefings.length, 1);
  assert.equal(briefings[0].status, 'completed');
});

test('résumé: master off + off creates nothing and cancels a stale scheduled résumé only', async () => {
  await configureOrchestrator({ isActive: false, dailyBriefing: 'off' });
  const emailActions = await createDueEmailActions();
  const staleBriefing = await supabaseDataService.createAgentAction({
    type: 'daily_briefing',
    status: 'scheduled',
    title: 'Résumé Jimy · 2026-12-24',
    reason: 'Test',
    rule: 'Test',
    payload: { date: '2026-12-24' },
    scheduled_for: '2026-12-24T06:00:00.000Z',
  });

  await new AgentOrchestratorService().tick(TICK_AT);

  const actions = await supabaseDataService.getAgentActions();
  assert.equal(actions.find((action) => action.id === staleBriefing.id)?.status, 'cancelled');
  assert.equal(actions.filter((action) => action.type === 'daily_briefing').length, 1);
  for (const original of Object.values(emailActions).filter((action) => action !== null)) {
    assert.equal(actions.find((action) => action.id === original.id)?.status, 'scheduled');
  }
  assert.equal((await supabaseDataService.getOutboundLogs()).length, 0);
});

test('résumé: master on preserves existing briefing and email-action processing', async () => {
  await configureOrchestrator({ isActive: true, dailyBriefing: 'auto', followUps: 'auto' });
  const { followUp } = await createDueEmailActions(false);

  await new AgentOrchestratorService().tick(TICK_AT);

  const actions = await supabaseDataService.getAgentActions();
  assert.equal(actions.find((action) => action.type === 'daily_briefing')?.status, 'completed');
  assert.equal(actions.find((action) => action.id === followUp.id)?.status, 'completed');
  assert.equal((await supabaseDataService.getOutboundLogs()).length, 1);
});
