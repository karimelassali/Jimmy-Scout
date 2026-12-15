import { TemplateParams } from './de.template.ts';
import { escapeHtml } from '@/packages/types/src/swiss.ts';

/**
 * Initial outreach letter — Italian equivalent of Karim's French text
 * (15 Dec 2026). Hooks and equipment_focus deliberately do NOT inject
 * into this letter: it must read exactly as written, plus the STOP
 * opt-out line. Sender phone/email come from settings via TemplateParams.
 */
export function generateItTemplate(params: TemplateParams) {
  const tone = params.tone || 'swiss_formal';

  const subject =
    tone === 'fast_cash'
      ? `Acquisto immediato macchinari da cantiere — ${params.companyName}`
      : tone === 'approachable_trade'
      ? `Acquisto diretto mezzi d'opera — ${params.companyName}`
      : `Acquisto macchinari da cantiere — ${params.companyName}`;

  const categories = [
    'Materiale per lavori pubblici;',
    'Mezzi e macchinari da cantiere e da costruzione;',
    'Mezzi e attrezzature da cava;',
    'Escavatori idraulici, mini-escavatori, pale gommate, bulldozer, dumper e altri mezzi di tutte le dimensioni;',
    'Camion e veicoli commerciali;',
    'Furgoni e furgoncini;',
    'Automobili e utilitarie.',
  ];

  const body = `Gentili Signore e Signori,

siamo lieti di presentarvi **Jimmy Export**, azienda con sede a Berna, in Svizzera, specializzata nell’acquisto di materiali, mezzi e veicoli destinati alla rivendita e all’esportazione.

Siamo interessati in particolare all’acquisto delle seguenti categorie:

${categories.map((item) => `- ${item}`).join('\n')}

Nell’ambito dello sviluppo della nostra attività, desideriamo instaurare relazioni commerciali durature con aziende, professionisti e rivenditori che dispongono di materiali o veicoli da vendere.

Se disponete attualmente o prossimamente di materiale da cedere, vi invitiamo a inviarci le vostre offerte, accompagnate, se possibile, da foto, caratteristiche tecniche e dai vostri prezzi di vendita.

Restiamo a vostra disposizione per valutare le vostre proposte e prendere in considerazione una collaborazione seria e duratura.

In attesa di un vostro riscontro, vi ringraziamo per l’attenzione e porgiamo cordiali saluti.

**Jimmy Export**
Acquisto – Rivendita – Esportazione
Berna, Svizzera

Telefono: ${params.senderPhone}
E-mail: ${params.senderEmail}

--
Se non desidera ricevere altri messaggi, risponda semplicemente STOP.`;

  const safePhone = escapeHtml(params.senderPhone);
  const safeEmail = escapeHtml(params.senderEmail);

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body style="margin: 0; padding: 0; background-color: #ffffff; font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #202124; line-height: 1.5;">
  <div style="max-width: 600px;">
    <p style="margin: 0 0 14px 0;">Gentili Signore e Signori,</p>

    <p style="margin: 0 0 14px 0;">
      siamo lieti di presentarvi <strong>Jimmy Export</strong>, azienda con sede a Berna, in Svizzera, specializzata nell’acquisto di materiali, mezzi e veicoli destinati alla rivendita e all’esportazione.
    </p>

    <p style="margin: 0 0 6px 0;">Siamo interessati in particolare all’acquisto delle seguenti categorie:</p>
    <ul style="margin: 0 0 14px 0; padding-left: 20px; color: #202124;">
      ${categories.map((item) => `<li style="margin-bottom: 4px;">${escapeHtml(item)}</li>`).join('\n      ')}
    </ul>

    <p style="margin: 0 0 14px 0;">
      Nell’ambito dello sviluppo della nostra attività, desideriamo instaurare relazioni commerciali durature con aziende, professionisti e rivenditori che dispongono di materiali o veicoli da vendere.
    </p>

    <p style="margin: 0 0 14px 0;">
      Se disponete attualmente o prossimamente di materiale da cedere, vi invitiamo a inviarci le vostre offerte, accompagnate, se possibile, da foto, caratteristiche tecniche e dai vostri prezzi di vendita.
    </p>

    <p style="margin: 0 0 14px 0;">
      Restiamo a vostra disposizione per valutare le vostre proposte e prendere in considerazione una collaborazione seria e duratura.
    </p>

    <p style="margin: 0 0 20px 0;">
      In attesa di un vostro riscontro, vi ringraziamo per l’attenzione e porgiamo cordiali saluti.
    </p>

    <p style="margin: 0 0 14px 0;">
      <strong>Jimmy Export</strong><br />
      Acquisto – Rivendita – Esportazione<br />
      Berna, Svizzera
    </p>

    <p style="margin: 0 0 14px 0;">
      Telefono: <a href="tel:${safePhone}" style="color: #1a73e8; text-decoration: none;">${safePhone}</a><br />
      E-mail: <a href="mailto:${safeEmail}" style="color: #1a73e8; text-decoration: none;">${safeEmail}</a>
    </p>

    <p style="margin: 24px 0 0 0; font-size: 11px; color: #70757a;">
      Se non desidera ricevere altri messaggi, risponda semplicemente STOP.
    </p>
  </div>
</body>
</html>`;

  return { subject, body, html };
}
