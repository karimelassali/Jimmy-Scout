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
    const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
    const baseAppUrl = (
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.APP_URL ||
      (railwayDomain ? `https://${railwayDomain.replace(/^https?:\/\//, '')}` : '') ||
      'https://jimy-scout.vercel.app'
    ).replace(/\/$/, '');
    const deepLink = deal.leadId
      ? `${baseAppUrl}/?tab=leads&leadId=${encodeURIComponent(deal.leadId)}`
      : `${baseAppUrl}/?tab=leads`;

    const messageText = `🚨 <b>NOUVELLE OFFRE DE MACHINE DISPONIBLE</b>

🏢 <b>Entreprise:</b> ${escapeHtml(deal.companyName)} (${escapeHtml(deal.canton)})
🚜 <b>Matériel:</b> ${escapeHtml(machineryLine)}
💰 <b>Prix demandé:</b> ${escapeHtml(price)}
👤 <b>Vendeur:</b> ${escapeHtml(seller)}
📞 <b>Tél:</b> ${escapeHtml(phone)}
✉️ <b>Email:</b> ${escapeHtml(deal.sellerEmail)}

📝 <b>Résumé:</b> "${escapeHtml(deal.summary)}"

🔗 <a href="${escapeHtml(deepLink)}">Ouvrir l'offre dans JimiScout CRM</a>`;

    return this.sendToAll(messageText);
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
