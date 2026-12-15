import { PersonaHooks, ToneType } from '@/packages/types/src/database.ts';
import { escapeHtml } from '@/packages/types/src/swiss.ts';

export interface TemplateParams {
  companyName: string;
  recipientName?: string;
  canton: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  tone: ToneType;
  hooks: PersonaHooks;
  equipmentFocus?: string;
}

/**
 * Initial outreach letter — German equivalent of Karim's French text
 * (15 Dec 2026). Hooks and equipment_focus deliberately do NOT inject
 * into this letter: it must read exactly as written, plus the STOP
 * opt-out line. Sender phone/email come from settings via TemplateParams.
 */
export function generateDeTemplate(params: TemplateParams) {
  const tone = params.tone || 'swiss_formal';

  const subject =
    tone === 'fast_cash'
      ? `Sofortankauf Baumaschinen & LKW — ${params.companyName}`
      : tone === 'approachable_trade'
      ? `Direktankauf ab Werkhof im Kanton ${params.canton} — ${params.companyName}`
      : `Ankauf Baumaschinen & Nutzfahrzeuge — ${params.companyName}`;

  const categories = [
    'Geräte und Material für den Tiefbau;',
    'Baumaschinen und Baugeräte;',
    'Maschinen und Ausrüstung für Steinbrüche und Kieswerke;',
    'Hydraulikbagger, Minibagger, Radlader, Bulldozer, Dumper und andere Maschinen aller Grössen;',
    'Lastwagen und Nutzfahrzeuge;',
    'Lieferwagen und Kleintransporter;',
    'Personenwagen und Kleinwagen.',
  ];

  const body = `Sehr geehrte Damen und Herren,

wir freuen uns, Ihnen **Jimmy Export** vorzustellen, ein Unternehmen mit Sitz in Bern, Schweiz, spezialisiert auf den Ankauf von Material, Maschinen und Fahrzeugen für den Weiterverkauf und den Export.

Insbesondere interessieren wir uns für den Erwerb folgender Kategorien:

${categories.map((item) => `- ${item}`).join('\n')}

Im Rahmen der Weiterentwicklung unserer Tätigkeit möchten wir dauerhafte Geschäftsbeziehungen mit Unternehmen, Fachbetrieben und Händlern aufbauen, die Material oder Fahrzeuge zu verkaufen haben.

Falls Sie derzeit oder in nächster Zeit Material zu verkaufen haben, bitten wir Sie, uns Ihre Angebote zu übermitteln, wenn möglich mit Fotos, technischen Angaben und Ihren Verkaufspreisen.

Wir stehen Ihnen gerne zur Verfügung, um Ihre Vorschläge zu prüfen und eine ernsthafte, dauerhafte Zusammenarbeit zu besprechen.

Wir danken Ihnen für Ihre Aufmerksamkeit und verbleiben mit freundlichen Grüssen

**Jimmy Export**
Kauf – Verkauf – Export
Bern, Schweiz

Telefon: ${params.senderPhone}
E-Mail: ${params.senderEmail}

--
Falls Sie keine weiteren Nachrichten wünschen, antworten Sie einfach mit STOP.`;

  const safeCompany = escapeHtml(params.companyName);
  const safePhone = escapeHtml(params.senderPhone);
  const safeEmail = escapeHtml(params.senderEmail);

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="x-company" content="${safeCompany}">
</head>
<body style="margin: 0; padding: 0; background-color: #ffffff; font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #202124; line-height: 1.5;">
  <div style="max-width: 600px;">
    <p style="margin: 0 0 14px 0;">Sehr geehrte Damen und Herren,</p>

    <p style="margin: 0 0 14px 0;">
      wir freuen uns, Ihnen <strong>Jimmy Export</strong> vorzustellen, ein Unternehmen mit Sitz in Bern, Schweiz, spezialisiert auf den Ankauf von Material, Maschinen und Fahrzeugen für den Weiterverkauf und den Export.
    </p>

    <p style="margin: 0 0 6px 0;">Insbesondere interessieren wir uns für den Erwerb folgender Kategorien:</p>
    <ul style="margin: 0 0 14px 0; padding-left: 20px; color: #202124;">
      ${categories.map((item) => `<li style="margin-bottom: 4px;">${escapeHtml(item)}</li>`).join('\n      ')}
    </ul>

    <p style="margin: 0 0 14px 0;">
      Im Rahmen der Weiterentwicklung unserer Tätigkeit möchten wir dauerhafte Geschäftsbeziehungen mit Unternehmen, Fachbetrieben und Händlern aufbauen, die Material oder Fahrzeuge zu verkaufen haben.
    </p>

    <p style="margin: 0 0 14px 0;">
      Falls Sie derzeit oder in nächster Zeit Material zu verkaufen haben, bitten wir Sie, uns Ihre Angebote zu übermitteln, wenn möglich mit Fotos, technischen Angaben und Ihren Verkaufspreisen.
    </p>

    <p style="margin: 0 0 14px 0;">
      Wir stehen Ihnen gerne zur Verfügung, um Ihre Vorschläge zu prüfen und eine ernsthafte, dauerhafte Zusammenarbeit zu besprechen.
    </p>

    <p style="margin: 0 0 20px 0;">
      Wir danken Ihnen für Ihre Aufmerksamkeit und verbleiben mit freundlichen Grüssen
    </p>

    <p style="margin: 0 0 14px 0;">
      <strong>Jimmy Export</strong><br />
      Kauf – Verkauf – Export<br />
      Bern, Schweiz
    </p>

    <p style="margin: 0 0 14px 0;">
      Telefon: <a href="tel:${safePhone}" style="color: #1a73e8; text-decoration: none;">${safePhone}</a><br />
      E-Mail: <a href="mailto:${safeEmail}" style="color: #1a73e8; text-decoration: none;">${safeEmail}</a>
    </p>

    <p style="margin: 24px 0 0 0; font-size: 11px; color: #70757a;">
      Falls Sie keine weiteren Nachrichten wünschen, antworten Sie einfach mit STOP.
    </p>
  </div>
</body>
</html>`;

  return { subject, body, html };
}
