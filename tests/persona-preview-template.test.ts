import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const persona = readFileSync(
  new URL('../src/components/persona/PersonaScreen.tsx', import.meta.url),
  'utf8'
);
const outbound = readFileSync(
  new URL('../src/components/emails/OutboundEmailsScreen.tsx', import.meta.url),
  'utf8'
);

test('Persona Gmail preview renders the exact generated template body', () => {
  assert.ok(
    persona.includes('whitespace-pre-line') &&
      persona.includes('{renderPreviewBody(renderedTemplate.body)}') &&
      persona.includes('<strong key={i}>'),
    'preview must render renderedTemplate.body with line breaks preserved and **bold** shown as bold'
  );
  for (const oldCopy of [
    'Nous sommes acheteurs',
    'Nous recherchons actuellement',
    'Nos conditions',
    'wir kaufen laufend',
    'Unsere Konditionen',
    'acquistiamo regolarmente',
    'Le nostre condizioni',
    'Meilleures salutations',
    'previewSignature',
  ]) {
    assert.ok(!persona.includes(oldCopy), `Persona preview still contains old copy: ${oldCopy}`);
  }
});

test('sent-mail modal does not claim hook conditions are in the new letter', () => {
  assert.ok(
    !outbound.includes('Conditions commerciales dans ce courriel'),
    'modal must not present removed hook conditions as part of the sent letter'
  );
});
