import { config } from '../config/env.ts';
import { DetectedMachinery } from '@/packages/types/src/lead.ts';
import { escapeHtml } from '@/packages/types/src/swiss.ts';

export interface TelegramDealAlert {
  leadId?: string;
  companyName: string;
  canton: string;
  machinery: DetectedMachinery[];
  askingPrice?: string;
  sellerName?: string;
  sellerPhone?: string;
  sellerEmail: string;
  summary: string;
}

export interface TelegramReplyAlert {
  /** 'review' = vague/ambiguous reply needing a human look; 'reply' = other genuine human reply. */
  kind: 'review' | 'reply';
  leadId?: string;
  companyName: string;
  canton?: string;
  senderName?: string;
  senderEmail: string;
  summary: string;
  intent?: string;
  machinery?: DetectedMachinery[];
  askingPrice?: string;
}

export const DEFAULT_APP_BASE_URL = 'https://jimyscout-production.up.railway.app';

/**
 * Base URL for Telegram deep links. RAILWAY_PUBLIC_DOMAIN wins: production
 * runs on Railway, and stale APP_URL/NEXT_PUBLIC_APP_URL values (the old
 * jimy-scout.vercel.app) must not send Karim/Mimo to the outdated app.
 * Falls back to APP_URL/NEXT_PUBLIC_APP_URL (local dev), then the current
 * Railway production URL.
 */
export function resolveAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const railwayDomain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  const raw =
    (railwayDomain ? `https://${railwayDomain.replace(/^https?:\/\//, '')}` : '') ||
    env.APP_URL?.trim() ||
    env.NEXT_PUBLIC_APP_URL?.trim() ||
    DEFAULT_APP_BASE_URL;
  const withScheme = /^https?:\/\//.test(raw) ? raw : `https://${raw}`;
  return withScheme.replace(/\/+$/, '');
}

/** Deep link into the Dossiers (leads) tab, optionally opening one lead. */
export function buildLeadDeepLink(leadId?: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = resolveAppBaseUrl(env);
  return leadId ? `${base}/?tab=leads&leadId=${encodeURIComponent(leadId)}` : `${base}/?tab=leads`;
}

/** Pure formatter (unit-tested): lighter alert for non-confirmed replies. */
export function formatReplyNotification(
  alert: TelegramReplyAlert,
  env: NodeJS.ProcessEnv = process.env
): string {
  const title =
    alert.kind === 'review' ? '👀 <b>RÉPONSE À VÉRIFIER</b>' : '💬 <b>NOUVELLE RÉPONSE</b>';
  const machine = (alert.machinery || [])
    .map((m) => `${m.make_model}${m.year ? ` (${m.year})` : ''}`)
    .join(', ');
  const price = alert.askingPrice || alert.machinery?.[0]?.asking_price;
  const lines = [
    title,
    '🌐 <b>Source :</b> réponse e-mail',
    '',
    `🏢 <b>Entreprise:</b> ${escapeHtml(alert.companyName)}${alert.canton ? ` (${escapeHtml(alert.canton)})` : ''}`,
    `✉️ <b>De:</b> ${escapeHtml(alert.senderName ? `${alert.senderName} <${alert.senderEmail}>` : alert.senderEmail)}`,
  ];
  if (machine) lines.push(`🚜 <b>Matériel:</b> ${escapeHtml(machine)}`);
  if (price) lines.push(`💰 <b>Prix:</b> ${escapeHtml(price)}`);
  if (alert.intent) lines.push(`🏷️ <b>Type:</b> ${escapeHtml(alert.intent)}`);
  lines.push('', `📝 <b>Résumé:</b> "${escapeHtml(alert.summary)}"`);
  const label = alert.kind === 'review' ? "Vérifier dans JimiScout" : 'Ouvrir dans JimiScout';
  lines.push('', `🔗 <a href="${escapeHtml(buildLeadDeepLink(alert.leadId, env))}">${label}</a>`);
  return lines.join('\n');
}

/** Pure formatter (unit-tested): full hot-deal alert with deep link. */
export function formatDealNotification(
  deal: TelegramDealAlert,
  env: NodeJS.ProcessEnv = process.env
): string {
  const machineryLine =
    deal.machinery.length > 0
      ? deal.machinery
          .map(
            (m) =>
              `${m.make_model}${m.year ? ` (${m.year})` : ''}${
                m.hours ? ` • ${m.hours.toLocaleString()} hrs` : ''
              }`
          )
          .join(', ')
      : 'Matériel BTP';
  const price = deal.askingPrice || deal.machinery[0]?.asking_price || 'À négocier';
  const seller = deal.sellerName || 'Responsable Matériel';
  const phone = deal.sellerPhone || 'Non communiqué';
  const deepLink = buildLeadDeepLink(deal.leadId, env);

  return `🚨 <b>NOUVELLE OFFRE DE MACHINE DISPONIBLE</b>
🌐 <b>Source :</b> réponse e-mail

🏢 <b>Entreprise:</b> ${escapeHtml(deal.companyName)} (${escapeHtml(deal.canton)})
🚜 <b>Matériel:</b> ${escapeHtml(machineryLine)}
💰 <b>Prix demandé:</b> ${escapeHtml(price)}
👤 <b>Vendeur:</b> ${escapeHtml(seller)}
📞 <b>Tél:</b> ${escapeHtml(phone)}
✉️ <b>Email:</b> ${escapeHtml(deal.sellerEmail)}

📝 <b>Résumé:</b> "${escapeHtml(deal.summary)}"

🔗 <a href="${escapeHtml(deepLink)}">Ouvrir l'offre dans JimiScout CRM</a>`;
}

export interface TelegramOpportunityAlert {
  company_name: string;
  machine: string;
  signal: string;
  source_url: string;
  canton?: string | null;
  price_raw?: string | null;
}

/** Pure formatter (unit-tested): radar hit on a seller's own sale page.
 *  The source is named in plain words — Karim, 22 Dec 2026: alerts from
 *  different sources (seller site / seller portal / e-mail reply) looked
 *  alike, so he could not tell what he was opening. */
export function formatOpportunityAlert(opp: TelegramOpportunityAlert): string {
  const icon = opp.signal === 'liquidation' || opp.signal === 'auction' ? '🔴' : '🔥';
  let host = '';
  try { host = new URL(opp.source_url).hostname.replace(/^www\./, ''); } catch {}
  const lines = [
    `${icon} <b>Nouvelle opportunité</b>`,
    `🌐 <b>Source :</b> site du vendeur${host ? ` (${escapeHtml(host)})` : ''}`,
    `${escapeHtml(opp.company_name)}${opp.canton ? ` (${escapeHtml(opp.canton)})` : ''}`,
    `🚜 ${escapeHtml(opp.machine)}`,
  ];
  if (opp.price_raw) lines.push(`💰 ${escapeHtml(opp.price_raw)}`);
  lines.push(`<a href="${escapeHtml(opp.source_url)}">Voir la machine sur le site du vendeur</a>`);
  return lines.join('\n');
}

export interface TelegramSendResult {
  success: boolean;
  messageId?: number;
  simulated?: boolean;
  error?: string;
  /** Recipient counts only — chat IDs are never exposed in results/logs. */
  recipients?: { attempted: number; delivered: number; failed: number };
  /** Per-recipient failures, identified by 1-based position, never by chat ID. */
  recipientErrors?: string[];
}

/**
 * TELEGRAM_CLIENT_CHAT_ID accepts one chat ID or several separated by commas
 * (e.g. "111,222") so the résumé and deal alerts can go to more than one
 * person. Trims whitespace, drops empties and duplicates, preserves order.
 */
export function parseTelegramChatIds(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export class TelegramService {
  private botToken(): string {
    return (process.env.TELEGRAM_BOT_TOKEN ?? config.telegram.botToken ?? '').trim();
  }

  private chatIds(): string[] {
    return parseTelegramChatIds(process.env.TELEGRAM_CLIENT_CHAT_ID ?? config.telegram.chatId);
  }

  /** Send one message to every configured recipient; success if any succeeds. */
  private async sendToAll(text: string): Promise<TelegramSendResult> {
    const token = this.botToken();
    const chatIds = this.chatIds();
    if (!token || chatIds.length === 0) {
      return { success: false, error: 'Telegram n’est pas configuré.' };
    }

    let delivered = 0;
    let firstMessageId: number | undefined;
    const recipientErrors: string[] = [];

    for (const [index, chatId] of chatIds.entries()) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          delivered += 1;
          if (firstMessageId === undefined) firstMessageId = data.result?.message_id;
        } else {
          recipientErrors.push(`recipient ${index + 1}: ${data?.description || 'Telegram a refusé le message.'}`);
        }
      } catch (err: any) {
        recipientErrors.push(`recipient ${index + 1}: ${err?.message || 'Connexion à Telegram impossible.'}`);
      }
    }

    const recipients = { attempted: chatIds.length, delivered, failed: chatIds.length - delivered };
    if (delivered > 0) {
      return {
        success: true,
        messageId: firstMessageId,
        recipients,
        ...(recipientErrors.length > 0 ? { recipientErrors } : {}),
      };
    }
    return {
      success: false,
      error: recipientErrors.join('; ') || 'Telegram a refusé le message.',
      recipients,
      recipientErrors,
    };
  }

  async sendText(text: string): Promise<TelegramSendResult> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { success: true, messageId: Math.floor(10000 + Math.random() * 90000), simulated: true };
    }
    return this.sendToAll(text);
  }

  async sendDealNotification(deal: TelegramDealAlert): Promise<TelegramSendResult & { botUsername?: string }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return {
        success: true,
        messageId: Math.floor(10000 + Math.random() * 90000),
        botUsername: 'Jimy_scout_bot',
        simulated: true,
      };
    }

    if (!this.botToken() || this.chatIds().length === 0) {
      return {
        success: false,
        error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CLIENT_CHAT_ID is not configured.',
      };
    }

    return this.sendToAll(formatDealNotification(deal));
  }

  /** Alert for genuine replies that are not confirmed hot deals. Goes to all recipients. */
  async sendReplyNotification(alert: TelegramReplyAlert): Promise<TelegramSendResult> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { success: true, messageId: Math.floor(10000 + Math.random() * 90000), simulated: true };
    }
    return this.sendToAll(formatReplyNotification(alert));
  }

  async sendOpportunityAlert(opp: TelegramOpportunityAlert): Promise<TelegramSendResult> {
    return this.sendText(formatOpportunityAlert(opp));
  }
  async sendCallbackReminder(companyName: string, phone: string|null, note: string|null): Promise<TelegramSendResult> {
    return this.sendText(`⏰ <b>Rappel d’appel</b>\n${escapeHtml(companyName)}${phone?`\n📞 ${escapeHtml(phone)}`:''}${note?`\n${escapeHtml(note)}`:''}`);
  }
  async verifyBot(): Promise<{
    connected: boolean;
    username?: string;
    /** Number of configured recipients (chat IDs themselves are not exposed). */
    recipientCount?: number;
    error?: string;
  }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { connected: true, username: 'Jimy_scout_bot', recipientCount: 1 };
    }

    const token = this.botToken();
    if (!token) {
      return { connected: false, error: 'Missing TELEGRAM_BOT_TOKEN' };
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
      const data = await res.json();
      if (data.ok) {
        return {
          connected: true,
          username: data.result?.username,
          recipientCount: this.chatIds().length,
        };
      }
      return { connected: false, error: data.description || 'Invalid token' };
    } catch (err: any) {
      return { connected: false, error: err?.message };
    }
  }
}

export const telegramService = new TelegramService();
