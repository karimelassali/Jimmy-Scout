import nodemailer, { type Transporter } from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/env.ts';

export interface SendMailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  fromName?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: Array<{
    filename: string;
    path?: string;
    content?: any;
    cid?: string;
    contentType?: string;
  }>;
}

const UNREPLACED_PLACEHOLDER_PATTERN = /\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/g;

/**
 * Safety guard (QA issue 9): the pre-rewrite templates used {{company_name}}
 * placeholders and sent emails went out with one unreplaced. Current
 * templates interpolate directly, but any subject/body passing through here
 * is scanned once more and leftover {{...}} placeholders are stripped
 * (with a dangling " — " left behind cleaned up) instead of ever reaching
 * a seller. Returns the cleaned text unchanged when nothing was found.
 */
export function stripUnreplacedPlaceholders(value: string): string {
  if (!value || !value.includes('{{')) return value;
  const removed = value.match(UNREPLACED_PLACEHOLDER_PATTERN) || [];
  if (!removed.length) return value;
  const cleaned = value
    .replace(UNREPLACED_PLACEHOLDER_PATTERN, '')
    .replace(/ {2,}/g, ' ')
    .replace(/\s+[—–-]\s*$/, '')
    .trim();
  console.error(
    `[SMTP] Stripped unreplaced placeholder(s) before sending: ${Array.from(
      new Set(removed)
    ).join(', ')}`
  );
  return cleaned;
}

/**
 * Resolve placeholders in a subject that is being STORED (inbound reply or
 * a manual reply), not sent. Unlike stripUnreplacedPlaceholders, a
 * {{company_name}} token is replaced with the matched company name when it
 * is known — a reply subject of "Re: Reprise de matériel — {{company_name}}"
 * (from an outbound email sent before the strip guard existed, 13 Nov 2026)
 * becomes "Re: Reprise de matériel — PraderLosinger SA" instead of losing
 * the company name entirely. Any other leftover {{...}} token is stripped.
 */
export function resolveSubjectPlaceholders(
  subject: string,
  companyName?: string | null
): string {
  if (!subject || !subject.includes('{{')) return subject;
  const name = (companyName || '').trim();
  const resolved = name
    ? subject.replace(/\{\{\s*company_name\s*\}\}/gi, name)
    : subject;
  return stripUnreplacedPlaceholders(resolved);
}

export interface ResendSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Send one email through the Resend HTTPS API (https://api.resend.com/emails).
 * This is the primary path in production: Railway blocks outbound SMTP, so
 * nodemailer can never connect from the Railway network (verified 2 Dec
 * 2026 — "Connection timeout" on ports 465 and 587, while the same host
 * answers fine from outside Railway). Attachments are sent as base64
 * content; a single unreadable attachment is dropped, not fatal.
 */
export async function sendViaResend(
  options: SendMailOptions,
  senderDisplayName: string
): Promise<ResendSendResult> {
  const apiKey = config.resend.apiKey;
  if (!apiKey) return { success: false, error: 'RESEND_API_KEY is not configured.' };
  const fromEmail = config.resend.fromEmail;
  const attachments: Array<{ filename: string; content: string; content_type?: string }> = [];
  for (const att of options.attachments || []) {
    try {
      const content =
        typeof att.content === 'string'
          ? att.content
          : att.path
            ? fs.readFileSync(att.path).toString('base64')
            : null;
      if (content) {
        attachments.push({
          filename: att.filename,
          content,
          content_type: att.contentType,
        });
      }
    } catch {
      // Drop one bad attachment instead of failing the whole send.
    }
  }
  const headers: Record<string, string> = {};
  if (options.inReplyTo) headers['In-Reply-To'] = options.inReplyTo;
  if (options.references && options.references.length > 0) {
    headers.References = options.references.join(' ');
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${senderDisplayName} <${fromEmail}>`,
        to: [options.to],
        subject: stripUnreplacedPlaceholders(options.subject),
        text: stripUnreplacedPlaceholders(options.text),
        html: options.html ? stripUnreplacedPlaceholders(options.html) : undefined,
        reply_to: options.replyTo || config.resend.replyTo,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, error: body?.message || `Resend error ${res.status}` };
    }
    return { success: true, messageId: body?.id };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Resend request failed' };
  }
}

export class SmtpService {
  private transporter: Transporter | null = null;

  constructor() {
    this.initTransporter();
  }

  private initTransporter(overridePass?: string, overridePort?: number, overrideSecure?: boolean) {
    const password = overridePass || config.smtp.pass;
    if (!config.smtp.host || !config.smtp.user || !password) {
      return;
    }

    const port = overridePort !== undefined ? overridePort : config.smtp.port;
    const secure = overrideSecure !== undefined ? overrideSecure : config.smtp.secure;

    this.transporter = nodemailer.createTransport({
      host: config.smtp.host.trim(),
      port,
      secure,
      // Railway must never leave a dashboard request open for Nodemailer's
      // multi-minute defaults when an SMTP port is unreachable.
      connectionTimeout: 12_000,
      greetingTimeout: 12_000,
      socketTimeout: 25_000,
      auth: {
        user: config.smtp.user.trim(),
        pass: password.trim(),
      },
      tls: {
        rejectUnauthorized: false,
      },
    });
  }

  async sendMail(options: SendMailOptions): Promise<{
    success: boolean;
    messageId?: string;
    deliveryStatus?: 'accepted' | 'simulated' | 'failed' | 'bounced';
    error?: string;
  }> {
    // Last-resort placeholder guard (see stripUnreplacedPlaceholders): no
    // {{...}} token may ever leave this service, whatever built the email.
    const subject = stripUnreplacedPlaceholders(options.subject);
    const text = stripUnreplacedPlaceholders(options.text);
    const html = options.html ? stripUnreplacedPlaceholders(options.html) : undefined;

    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return {
        success: true,
        messageId: `<stub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@jimyexport.ch>`,
        deliveryStatus: 'simulated',
      };
    }

    const senderDisplayName = options.fromName || 'Jamal - JIMY EXPORT';

    // Primary path: Resend HTTPS API (Railway blocks outbound SMTP).
    if (config.resend.provider === 'resend' && config.resend.apiKey) {
      const resend = await sendViaResend(options, senderDisplayName);
      if (resend.success) {
        return {
          success: true,
          messageId: resend.messageId,
          deliveryStatus: 'accepted',
        };
      }
      console.warn('[SMTP] Resend send failed, falling back to SMTP:', resend.error);
    }

    this.initTransporter();

    if (!this.transporter) {
      return {
        success: false,
        deliveryStatus: 'failed',
        error: 'SMTP credentials (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured.',
      };
    }

    const attachments = options.attachments ? [...options.attachments] : [];
    const hasAvatarAttachment = attachments.some((att) => att.cid === 'jimy_export_profile_pic');

    if (!hasAvatarAttachment) {
      const potentialAvatarPaths = [
        path.resolve(process.cwd(), 'public/assets/jimy-export-avatar.jpg'),
        path.resolve(process.cwd(), 'public/assets/jimy-export-avatar.png'),
        path.resolve(process.cwd(), 'dist/assets/jimy-export-avatar.jpg'),
      ];
      for (const p of potentialAvatarPaths) {
        if (fs.existsSync(p)) {
          attachments.push({
            filename: 'jimy-export-avatar.jpg',
            path: p,
            cid: 'jimy_export_profile_pic',
            contentType: 'image/jpeg',
          });
          break;
        }
      }
    }

    const mailPayload: Record<string, any> = {
      from: `"${senderDisplayName}" <${config.smtp.user.trim()}>`,
      to: options.to,
      subject,
      text,
      html,
      replyTo: options.replyTo || config.smtp.user.trim(),
      attachments: attachments.length > 0 ? attachments : undefined,
    };

    if (options.inReplyTo) {
      mailPayload.inReplyTo = options.inReplyTo;
    }
    if (options.references && options.references.length > 0) {
      mailPayload.references = options.references;
    }

    try {
      const info = await this.transporter.sendMail(mailPayload);
      return {
        success: true,
        messageId: info.messageId,
        deliveryStatus: 'accepted',
      };
    } catch (firstError: any) {
      const errMsg = firstError?.message || '';
      console.warn('[SMTP] First send attempt failed:', errMsg);

      // If port 587 STARTTLS had a transport timeout, retry on port 465 SSL
      if (config.smtp.port === 587 && !errMsg.includes('535')) {
        try {
          this.initTransporter(config.smtp.pass, 465, true);
          if (this.transporter) {
            const info = await this.transporter.sendMail(mailPayload);
            return {
              success: true,
              messageId: info.messageId,
              deliveryStatus: 'accepted',
            };
          }
        } catch (portRetryErr: any) {
          console.error('[SMTP] Port 465 fallback failed:', portRetryErr?.message);
        }
      }

      const isBounce = /550|551|552|553|554|user unknown|mailbox unavailable/i.test(errMsg);
      return {
        success: false,
        deliveryStatus: isBounce ? 'bounced' : 'failed',
        error: errMsg || 'SMTP transmission failed',
      };
    }
  }

  async verifyConnection(): Promise<{ connected: boolean; error?: string }> {
    if (process.env.JIMISCOUT_STUB_EXTERNAL === 'true') {
      return { connected: true };
    }
    this.initTransporter();
    if (!this.transporter) {
      return { connected: false, error: 'Missing SMTP credentials' };
    }
    try {
      await this.transporter.verify();
      return { connected: true };
    } catch (err: any) {
      return { connected: false, error: err?.message || 'SMTP verification failed' };
    }
  }
}

export const smtpService = new SmtpService();
