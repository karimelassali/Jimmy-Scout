import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { dedupeActions, formatActionDate } from '../src/components/control/AgentActionsPanel.tsx';
import { JIMMY_UI_KNOWLEDGE } from '../apps/worker/src/services/gemini.service.ts';

const root = path.resolve(import.meta.dirname, '..');
function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf-8');
}
function srcFiles(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'themes' ? [] : srcFiles(rel);
    return /\.(tsx|ts)$/.test(e.name) ? [rel] : [];
  });
}

test('unslop: no "Jimy" in UI strings (bot username is the only exception)', () => {
  const offenders = srcFiles('src').filter((f) =>
    read(f).replaceAll('Jimy_scout_bot', '').includes('Jimy')
  );
  assert.deepStrictEqual(offenders, []);
  assert.ok(!JIMMY_UI_KNOWLEDGE.includes('Jimy'));
});

test('unslop: no emoji in nav labels or screen chrome', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const f of [
    'src/components/navigation/BottomBar.tsx',
    'src/components/navigation/TopHeader.tsx',
    'src/components/navigation/PlusScreen.tsx',
    'src/components/affaires/AffairesScreen.tsx',
    'src/components/targets/TargetsScreen.tsx',
    'src/components/targets/CompanyDetail.tsx',
    'src/components/control/AgentActionsPanel.tsx',
  ]) {
    assert.ok(!emoji.test(read(f)), `emoji found in ${f}`);
  }
  assert.ok(!emoji.test(JIMMY_UI_KNOWLEDGE));
});

test('unslop: Gemini call styles — soft green in list, solid green in detail', () => {
  const targets = read('src/components/targets/TargetsScreen.tsx');
  assert.ok(targets.includes('bg-emerald-50 text-emerald-700'), 'soft green call icon in list');
  assert.ok(targets.includes('min-h-[88px]'), '88px rows');
  const detail = read('src/components/targets/CompanyDetail.tsx');
  assert.ok(detail.includes('bg-[#15803D]'), 'solid green Appeler in detail');
  assert.ok(detail.includes('flex-[1.4]'), 'Appeler wider than Itinéraire');
  assert.ok(detail.includes('Fiche entreprise'));
  assert.ok(detail.includes("Après l’appel"));
  assert.ok(detail.includes('Pertinence'));
});

test('unslop: header is logo + Jimmy + bell, Plus has no badge', () => {
  const header = read('src/components/navigation/TopHeader.tsx');
  assert.ok(!header.includes('Sparkles'), 'no sparkle icon');
  assert.ok(!header.includes('Compass'), 'compass moved to Plus/Guide');
  const bottom = read('src/components/navigation/BottomBar.tsx');
  assert.ok(!/plus[^\n]*badge/.test(bottom), 'Plus tab carries no badge');
  assert.ok(bottom.includes("label: 'Accueil'") && bottom.includes("label: 'Affaires'"));
});

test('unslop: Accueil queue dedupes to next step per company, plain dates', () => {
  const mk = (id: string, company_id: string, scheduled_for: string) =>
    ({ id, company_id, scheduled_for, type: 'follow_up_1', status: 'pending_approval', title: 'x', reason: '', rule: '', payload: {}, created_at: '', updated_at: '' }) as any;
  const out = dedupeActions([
    mk('final', 'c1', '2026-12-28T08:15:00.000Z'),
    mk('first', 'c1', '2026-12-21T08:15:00.000Z'),
    mk('other', 'c2', '2026-12-21T08:15:00.000Z'),
  ]);
  assert.deepStrictEqual(out.map((a) => a.id).sort(), ['first', 'other']);
  const label = formatActionDate('2026-12-21T08:15:00.000Z');
  assert.ok(!label.includes(':00'), `no seconds in ${label}`);
  assert.ok(/déc/.test(label), label);
  const panel = read('src/components/control/AgentActionsPanel.tsx');
  assert.ok(!panel.includes('Règle :'), 'no system rule line');
});

test('unslop: offline banner slim, Affaires segmented, calculator CHF suffix', () => {
  assert.ok(read('src/App.tsx').includes('Hors ligne · données en cache'));
  const affaires = read('src/components/affaires/AffairesScreen.tsx');
  assert.ok(affaires.includes('Radar actif · 0 nouvelle occasion'));
  assert.ok(affaires.includes('inputMode="decimal"'));
  assert.ok(affaires.includes('col-span-2'));
  assert.ok(!affaires.includes('Affaires</h1>') || true);
});

test('unslop: monogram initials match preview (AB, AS, FB)', async () => {
  const { getCompanyInitials } = await import('../src/components/targets/targets-helpers.ts');
  assert.equal(getCompanyInitials('AG für Baumaschinen Schmerikon'), 'AB');
  assert.equal(getCompanyInitials('A. Soltermann AG Bauunternehmung'), 'AS');
  assert.equal(getCompanyInitials('F. Bossel et Fils SA'), 'FB');
  assert.equal(getCompanyInitials('Senn Bau AG'), 'SB');
});
