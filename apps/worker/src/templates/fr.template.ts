import { TemplateParams } from './de.template.ts';
import { escapeHtml } from '@/packages/types/src/swiss.ts';

/**
 * Initial outreach letter (Karim's text, 15 Dec 2026).
 * Hooks and equipment_focus deliberately do NOT inject into this letter:
 * it must read exactly as written, plus the STOP opt-out line.
 * Sender phone/email come from settings via TemplateParams.
 */
export function generateFrTemplate(params: TemplateParams) {
  const tone = params.tone || 'swiss_formal';

  const subject =
    tone === 'fast_cash'
      ? `Rachat immédiat de machines BTP — ${params.companyName}`
      : tone === 'approachable_trade'
      ? `Achat direct machines de chantier — ${params.companyName}`
      : `Achat de machines de chantier — ${params.companyName}`;

  const categories = [
    'Matériel de travaux publics (TP) ;',
    'Engins de chantier et de construction ;',
    'Engins et équipements de carrière ;',
    'Pelles hydrauliques, mini-pelles, chargeuses, bulldozers, dumpers et autres engins de toutes tailles ;',
    'Camions et véhicules utilitaires ;',
    'Fourgons et fourgonnettes ;',
    'Voitures de tourisme et citadines.',
  ];

  const body = `Madame, Monsieur,

Nous avons le plaisir de vous présenter **Jimmy Export**, entreprise basée à Berne, en Suisse, spécialisée dans l’achat de matériels, d’engins et de véhicules destinés à la revente et à l’exportation.

Nous sommes notamment intéressés par l’acquisition des catégories suivantes :

${categories.map((item) => `- ${item}`).join('\n')}

Dans le cadre du développement de notre activité, nous souhaitons établir des relations commerciales durables avec les entreprises, professionnels et revendeurs disposant de matériels ou de véhicules à vendre.

Si vous disposez actuellement ou prochainement de matériel à céder, nous vous invitons à nous transmettre vos offres, accompagnées, si possible, de photos, de caractéristiques techniques et de vos prix de vente.

Nous sommes à votre disposition pour étudier vos propositions et envisager une collaboration sérieuse et durable.

Dans l’attente de votre retour, nous vous remercions pour votre attention et vous prions d’agréer, Madame, Monsieur, nos salutations distinguées.

**Jimmy Export**
Achat – Revente – Exportation
Berne, Suisse

Téléphone : ${params.senderPhone}
E-mail : ${params.senderEmail}

--
Si vous ne souhaitez plus recevoir nos messages, répondez simplement STOP.`;

  const safePhone = escapeHtml(params.senderPhone);
  const safeEmail = escapeHtml(params.senderEmail);

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body style="margin: 0; padding: 0; background-color: #ffffff; font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #202124; line-height: 1.5;">
  <div style="max-width: 600px;">
    <p style="margin: 0 0 14px 0;">Madame, Monsieur,</p>

    <p style="margin: 0 0 14px 0;">
      Nous avons le plaisir de vous présenter <strong>Jimmy Export</strong>, entreprise basée à Berne, en Suisse, spécialisée dans l’achat de matériels, d’engins et de véhicules destinés à la revente et à l’exportation.
    </p>

    <p style="margin: 0 0 6px 0;">Nous sommes notamment intéressés par l’acquisition des catégories suivantes :</p>
    <ul style="margin: 0 0 14px 0; padding-left: 20px; color: #202124;">
      ${categories.map((item) => `<li style="margin-bottom: 4px;">${escapeHtml(item)}</li>`).join('\n      ')}
    </ul>

    <p style="margin: 0 0 14px 0;">
      Dans le cadre du développement de notre activité, nous souhaitons établir des relations commerciales durables avec les entreprises, professionnels et revendeurs disposant de matériels ou de véhicules à vendre.
    </p>

    <p style="margin: 0 0 14px 0;">
      Si vous disposez actuellement ou prochainement de matériel à céder, nous vous invitons à nous transmettre vos offres, accompagnées, si possible, de photos, de caractéristiques techniques et de vos prix de vente.
    </p>

    <p style="margin: 0 0 14px 0;">
      Nous sommes à votre disposition pour étudier vos propositions et envisager une collaboration sérieuse et durable.
    </p>

    <p style="margin: 0 0 20px 0;">
      Dans l’attente de votre retour, nous vous remercions pour votre attention et vous prions d’agréer, Madame, Monsieur, nos salutations distinguées.
    </p>

    <p style="margin: 0 0 14px 0;">
      <strong>Jimmy Export</strong><br />
      Achat – Revente – Exportation<br />
      Berne, Suisse
    </p>

    <p style="margin: 0 0 14px 0;">
      Téléphone : <a href="tel:${safePhone}" style="color: #1a73e8; text-decoration: none;">${safePhone}</a><br />
      E-mail : <a href="mailto:${safeEmail}" style="color: #1a73e8; text-decoration: none;">${safeEmail}</a>
    </p>

    <p style="margin: 24px 0 0 0; font-size: 11px; color: #70757a;">
      Si vous ne souhaitez plus recevoir nos messages, répondez simplement STOP.
    </p>
  </div>
</body>
</html>`;

  return { subject, body, html };
}
