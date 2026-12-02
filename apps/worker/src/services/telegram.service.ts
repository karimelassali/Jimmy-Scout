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

export class TelegramService {
  async sendText(text: string): Promise<{ success: boolean; messageId?: number; simulated?: boolean; error?: string }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { success: true, messageId: Math.floor(10000 + Math.random() * 90000), simulated: true };
    }
    const token = config.telegram.botToken?.trim();
    const chatId = config.telegram.chatId?.trim();
    if (!token || !chatId) return { success: false, error: 'Telegram n’est pas configuré.' };
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      const data = await res.json();
      return res.ok && data.ok
        ? { success: true, messageId: data.result?.message_id }
        : { success: false, error: data?.description || 'Telegram a refusé le message.' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Connexion à Telegram impossible.' };
    }
  }

  async sendDealNotification(deal: TelegramDealAlert): Promise<{
    success: boolean;
    messageId?: number;
    botUsername?: string;
    simulated?: boolean;
    error?: string;
  }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return {
        success: true,
        messageId: Math.floor(10000 + Math.random() * 90000),
        botUsername: 'Jimy_scout_bot',
        simulated: true,
      };
    }

    const token = config.telegram.botToken?.trim();
    const chatId = config.telegram.chatId?.trim();

    if (!token || !chatId) {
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

    try {
      const url = `https://api.telegram.org/bot${token}/sendMessage`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: messageText,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        return {
          success: false,
          error: data?.description || 'Telegram API rejected message',
        };
      }

      return {
        success: true,
        messageId: data?.result?.message_id,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network failure contacting Telegram API',
      };
    }
  }

  async verifyBot(): Promise<{
    connected: boolean;
    username?: string;
    chatId?: string;
    error?: string;
  }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { connected: true, username: 'Jimy_scout_bot', chatId: 'stub-chat' };
    }

    const token = config.telegram.botToken?.trim();
    const chatId = config.telegram.chatId?.trim();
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
          chatId,
        };
      }
      return { connected: false, error: data.description || 'Invalid token' };
    } catch (err: any) {
      return { connected: false, error: err?.message };
    }
  }
}

export const telegramService = new TelegramService();
