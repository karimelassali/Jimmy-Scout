import test from 'node:test';
import assert from 'node:assert';
import { generateDeTemplate } from '../apps/worker/src/templates/de.template.ts';
import { generateFrTemplate } from '../apps/worker/src/templates/fr.template.ts';
import { generateItTemplate } from '../apps/worker/src/templates/it.template.ts';

const PARAMS = {
  companyName: 'Exemple SA',
  canton: 'VD',
  senderName: 'Mokhtar',
  senderEmail: 'info@jimyexport.ch',
  senderPhone: '+39 351 993 9559',
  tone: 'approachable_trade' as const,
  hooks: { cash_settlement: true, transport_covered: true, as_is: true },
  equipmentFocus: 'Pelles sur chenilles 15–30t, camions benne 4 essieux, chargeuses sur pneus, concasseurs',
};

test('FR letter is Karim text with sender vars substituted and STOP kept', () => {
  const fr = generateFrTemplate(PARAMS);
  assert.strictEqual(fr.subject, 'Achat direct machines de chantier — Exemple SA');
  for (const line of [
    'Madame, Monsieur,',
    'Jimmy Export, entreprise basée à Berne, en Suisse',
    '- Matériel de travaux publics (TP) ;',
    '- Engins de chantier et de construction ;',
    '- Engins et équipements de carrière ;',
    '- Pelles hydrauliques, chargeuses, bulldozers, dumpers et autres machines lourdes ;',
    '- Camions et véhicules utilitaires ;',
    '- Fourgons et fourgonnettes ;',
    '- Voitures de tourisme et citadines.',
    'relations commerciales durables',
    'photos, de caractéristiques techniques et de vos prix de vente',
    'nos salutations distinguées.',
    'Jimmy Export\nAchat – Revente – Exportation\nBerne, Suisse',
    'Téléphone : +39 351 993 9559',
    'E-mail : info@jimyexport.ch',
    'Si vous ne souhaitez plus recevoir nos messages, répondez simplement STOP.',
  ]) assert.ok(fr.body.includes(line), `FR body missing: ${line}`);
  assert.ok(!fr.body.includes('[Votre'), 'no unreplaced [Votre ...] placeholder');
  assert.ok(fr.html.includes('Voitures de tourisme et citadines.'));
  assert.ok(fr.html.includes('STOP'));
});

test('DE and IT letters mirror the structure, categories and signature', () => {
  const de = generateDeTemplate({ ...PARAMS, canton: 'ZH' });
  const it = generateItTemplate({ ...PARAMS, canton: 'TI' });
  assert.strictEqual(de.subject, 'Direktankauf ab Werkhof im Kanton ZH — Exemple SA');
  assert.strictEqual(it.subject, "Acquisto diretto mezzi d'opera — Exemple SA");
  for (const line of [
    'Sehr geehrte Damen und Herren,',
    'Jimmy Export vorzustellen, ein Unternehmen mit Sitz in Bern, Schweiz',
    '- Geräte und Material für den Tiefbau;',
    '- Baumaschinen und Baugeräte;',
    '- Maschinen und Ausrüstung für Steinbrüche und Kieswerke;',
    '- Hydraulikbagger, Radlader, Bulldozer, Dumper und andere Schwermaschinen;',
    '- Lastwagen und Nutzfahrzeuge;',
    '- Lieferwagen und Kleintransporter;',
    '- Personenwagen und Kleinwagen.',
    'Jimmy Export\nKauf – Verkauf – Export\nBern, Schweiz',
    'Telefon: +39 351 993 9559',
    'E-Mail: info@jimyexport.ch',
    'Falls Sie keine weiteren Nachrichten wünschen, antworten Sie einfach mit STOP.',
  ]) assert.ok(de.body.includes(line), `DE body missing: ${line}`);
  for (const line of [
    'Gentili Signore e Signori,',
    'Jimmy Export, azienda con sede a Berna, in Svizzera',
    '- Materiale per lavori pubblici;',
    '- Mezzi e macchinari da cantiere e da costruzione;',
    '- Mezzi e attrezzature da cava;',
    '- Escavatori idraulici, pale gommate, bulldozer, dumper e altre macchine pesanti;',
    '- Camion e veicoli commerciali;',
    '- Furgoni e furgoncini;',
    '- Automobili e utilitarie.',
    'Jimmy Export\nAcquisto – Rivendita – Esportazione\nBerna, Svizzera',
    'Telefono: +39 351 993 9559',
    'E-mail: info@jimyexport.ch',
    'Se non desidera ricevere altri messaggi, risponda semplicemente STOP.',
  ]) assert.ok(it.body.includes(line), `IT body missing: ${line}`);
  assert.ok(de.html.includes('STOP') && it.html.includes('STOP'));
});

test('hooks and equipment_focus never inject into the initial letter', () => {
  for (const render of [generateFrTemplate(PARAMS), generateDeTemplate(PARAMS), generateItTemplate(PARAMS)]) {
    for (const injected of ['15–30t', 'concasseurs', 'Transport et convoi', 'Werkhof', 'piazzale', 'en l’état', 'Ist-Zustand', 'visto e piaciuto', '{{', '[Votre']) {
      assert.ok(!render.body.includes(injected), `body must not contain injected text: ${injected}`);
      assert.ok(!render.html.includes(injected), `html must not contain injected text: ${injected}`);
    }
  }
});
