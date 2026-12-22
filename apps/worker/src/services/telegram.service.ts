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
  /** Real offer photos only (e.g. seller_photos on the dossier); never stock. */
  imageUrls?: string[];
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
  imageUrls?: string[];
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
  image_url?: string | null;
  image_urls?: string[];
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


/** Telegram photo captions cap at 1024 chars. Truncate the body, never the
 *  final link line, so source + exact listing link always survive. */
export function truncateTelegramCaption(text: string, max = 1024): string {
  if (text.length <= max) return text;
  const lines = text.split('\n');
  const linkLine = lines.length > 1 && lines[lines.length - 1].includes('<a href=') ? lines.pop()! : '';
  const suffix = linkLine ? `\n…\n${linkLine}` : '…';
  const body = lines.join('\n');
  return body.slice(0, Math.max(0, max - suffix.length)).trimEnd() + suffix;
}

/** Offer photos for an alert: real http(s) image URLs only, deduped, cap 5
 *  (one sendPhoto, or a sendMediaGroup album when several). */
export function sanitizeOfferPhotoUrls(input?: Array<string | null | undefined> | null): string[] {
  const out: string[] = []; const seen = new Set<string>();
  for (const raw of input || []) {
    const url = String(raw || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url) || seen.has(url)) continue;
    if (/logo|favicon|icon|sprite|avatar|placeholder|tracking|pixel|dummy|portrait/i.test(url)) continue;
    seen.add(url); out.push(url);
    if (out.length >= 5) break;
  }
  return out;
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
  /** Photos attached to the alert (0 = text only / fell back to text). */
  photos?: number;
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

  /** One Telegram API call; returns message_id on success, throws with the
   *  Telegram description otherwise. Media groups return an array. */
  private async callTelegram(token: string, method: string, payload: Record<string, unknown>): Promise<number | undefined> {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      return Array.isArray(data.result) ? data.result[0]?.message_id : data.result?.message_id;
    }
    throw new Error(data?.description || 'Telegram a refusé le message.');
  }

  /** Send one alert to every configured recipient; success if any succeeds.
   *  With real offer photos (Karim, 22 Dec 2026): one photo = sendPhoto,
   *  several = sendMediaGroup album (cap 5, caption on the first). If the
   *  photo send fails for a recipient, that recipient still gets the full
   *  text via sendMessage — an alert is never lost over a picture. */
  private async sendToAll(text: string, imageUrls?: Array<string | null | undefined> | null): Promise<TelegramSendResult> {
    const token = this.botToken();
    const chatIds = this.chatIds();
    if (!token || chatIds.length === 0) {
      return { success: false, error: 'Telegram n’est pas configuré.' };
    }
    const photos = sanitizeOfferPhotoUrls(imageUrls);
    const caption = truncateTelegramCaption(text);

    let delivered = 0;
    let photosDelivered = 0;
    let firstMessageId: number | undefined;
    const recipientErrors: string[] = [];

    for (const [index, chatId] of chatIds.entries()) {
      try {
        let messageId: number | undefined;
        if (photos.length === 1) {
          messageId = await this.callTelegram(token, 'sendPhoto', {
            chat_id: chatId, photo: photos[0], caption, parse_mode: 'HTML',
          });
          photosDelivered += 1;
        } else if (photos.length > 1) {
          messageId = await this.callTelegram(token, 'sendMediaGroup', {
            chat_id: chatId,
            media: photos.map((photo, i) => ({
              type: 'photo', media: photo,
              ...(i === 0 ? { caption, parse_mode: 'HTML' } : {}),
            })),
          });
          photosDelivered += 1;
        } else {
          messageId = await this.callTelegram(token, 'sendMessage', {
            chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
          });
        }
        delivered += 1;
        if (firstMessageId === undefined) firstMessageId = messageId;
      } catch (err: any) {
        // Photo path failed (bad URL, Telegram fetch refused…): fall back
        // to the plain text alert for this recipient.
        if (photos.length > 0) {
          try {
            const messageId = await this.callTelegram(token, 'sendMessage', {
              chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
            });
            delivered += 1;
            if (firstMessageId === undefined) firstMessageId = messageId;
            recipientErrors.push(`recipient ${index + 1}: photo failed (${err?.message || 'error'}), text sent instead`);
            continue;
          } catch (fallbackErr: any) {
            recipientErrors.push(`recipient ${index + 1}: ${fallbackErr?.message || 'Connexion à Telegram impossible.'}`);
            continue;
          }
        }
        recipientErrors.push(`recipient ${index + 1}: ${err?.message || 'Connexion à Telegram impossible.'}`);
      }
    }

    const recipients = { attempted: chatIds.length, delivered, failed: chatIds.length - delivered };
    if (delivered > 0) {
      return {
        success: true,
        messageId: firstMessageId,
        recipients,
        photos: photosDelivered > 0 ? photos.length : 0,
        ...(recipientErrors.length > 0 ? { recipientErrors } : {}),
      };
    }
    return {
      success: false,
      error: recipientErrors.join('; ') || 'Telegram a refusé le message.',
      recipients,
      recipientErrors,
      photos: 0,
    };
  }

  async sendText(text: string, imageUrls?: Array<string | null | undefined> | null): Promise<TelegramSendResult> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { success: true, messageId: Math.floor(10000 + Math.random() * 90000), simulated: true, photos: sanitizeOfferPhotoUrls(imageUrls).length };
    }
    return this.sendToAll(text, imageUrls);
  }

  async sendDealNotification(deal: TelegramDealAlert): Promise<TelegramSendResult & { botUsername?: string }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return {
        success: true,
        messageId: Math.floor(10000 + Math.random() * 90000),
        botUsername: 'Jimy_scout_bot',
        simulated: true,
        photos: sanitizeOfferPhotoUrls(deal.imageUrls).length,
      };
    }

    if (!this.botToken() || this.chatIds().length === 0) {
      return {
        success: false,
        error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CLIENT_CHAT_ID is not configured.',
      };
    }

    return this.sendToAll(formatDealNotification(deal), deal.imageUrls);
  }

  /** Alert for genuine replies that are not confirmed hot deals. Goes to all recipients. */
  async sendReplyNotification(alert: TelegramReplyAlert): Promise<TelegramSendResult> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { success: true, messageId: Math.floor(10000 + Math.random() * 90000), simulated: true, photos: sanitizeOfferPhotoUrls(alert.imageUrls).length };
    }
    return this.sendToAll(formatReplyNotification(alert), alert.imageUrls);
  }

  async sendOpportunityAlert(opp: TelegramOpportunityAlert): Promise<TelegramSendResult> {
    return this.sendText(formatOpportunityAlert(opp), [...(opp.image_urls || []), opp.image_url]);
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
