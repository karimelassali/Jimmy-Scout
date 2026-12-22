import { supabaseDataService } from './supabase.service.ts';
import { geminiService, personalizeUnavailableSummary } from './gemini.service.ts';
import { resolveSubjectPlaceholders } from './smtp.service.ts';
import { telegramService } from './telegram.service.ts';
import { computeDurableMessageKey, extractLatestReplyText } from './imap.service.ts';
import { InboundLead } from '@/packages/types/src/lead.ts';
import { ALL_SWISS_CANTONS } from '@/packages/types/src/swiss.ts';
import { dealIntelligenceService } from './deal-intelligence.service.ts';
import { agentOrchestrator } from './agent-orchestrator.service.ts';
import { webPushService } from './web-push.service.ts';

export interface ProcessInboundEmailInput {
  senderEmail: string;
  companyName?: string;
  canton?: string;
  rawSubject: string;
  rawBody: string;
  latestReplyText?: string;
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  uid?: number | null;
  imapUid?: number | null;
  uidValidity?: string | null;
  isBounce?: boolean;
  isBounceReport?: boolean;
  bouncedRecipient?: string;
  receivedAt?: string;
  source?: string;
}

export interface ProcessInboundEmailResult {
  status:
    | 'processed'
    | 'duplicate'
    | 'deleted_ignored'
    | 'self_ignored'
    | 'bounce_handled'
    | 'unsubscribed'
    | 'not_interested_cooldown'
    | 'out_of_office'
    | 'irrelevant'
    | 'needs_review';
  analysis: any;
  lead: InboundLead | null;
  telegram?: any;
  isDuplicate: boolean;
  isDeleted?: boolean;
  messageKey: string;
}

function inferCantonFromText(text: string, fallback = 'CH'): string {
  const upper = text.toUpperCase();
  for (const canton of ALL_SWISS_CANTONS) {
    if (
      upper.includes(canton.name.toUpperCase()) ||
      upper.includes(canton.nameDe.toUpperCase()) ||
      upper.includes(canton.nameFr.toUpperCase()) ||
      upper.includes(canton.nameIt.toUpperCase())
    ) {
      return canton.code;
    }
  }
  return fallback;
}

/**
 * Our outbound subjects end with "— <Company Name>". A reply from a personal
 * mailbox (no company matches the sender address) still names the company it
 * answers, so the dossier can be filed under that company's CURRENT record
 * instead of guessing the canton from the reply text ("in Bern" → BE for a
 * Sion/VS company). Returns null when the subject names no known company.
 */
export function matchCompanyFromSubject(
  subject: string,
  companies: Array<{ id: string; name: string; canton: string }>
): { id: string; name: string; canton: string } | null {
  const suffix = (subject || '').split('—').pop()?.trim();
  if (!suffix) return null;
  const wanted = suffix.toLowerCase();
  return (
    companies.find((company) => company.name.trim().toLowerCase() === wanted) ||
    null
  );
}

/**
 * Which Telegram alert a reply gets. Karim's rule (16 Dec 2026): alert on
 * EVERY genuine human reply — a vague seller reply must not sit silently in
 * the review inbox. Only non-human noise stays silent: bounces/DSN (handled
 * before analysis), auto-replies (OUT_OF_OFFICE), opt-outs (UNSUBSCRIBE) and
 * IRRELEVANT spam/newsletters.
 */
export type ReplyAlertKind = 'deal' | 'review' | 'reply' | 'none';

export function replyAlertKind(analysis: {
  intent?: string;
  needs_review?: boolean;
  machinery_detected?: unknown[];
}): ReplyAlertKind {
  switch (analysis.intent) {
    case 'HOT_LEAD':
      return !analysis.needs_review && (analysis.machinery_detected || []).length > 0
        ? 'deal'
        : 'review';
    case 'NEEDS_REVIEW':
      return 'review';
    case 'NOT_INTERESTED':
      return 'reply';
    default:
      // UNSUBSCRIBE, OUT_OF_OFFICE, IRRELEVANT, unknown: no alert.
      return 'none';
  }
}

export class InboundProcessingService {
  async processInboundMessage(
    params: ProcessInboundEmailInput
  ): Promise<ProcessInboundEmailResult> {
    return this.processInboundEmail({
      ...params,
      uid: params.uid ?? params.imapUid,
      isBounce: params.isBounce ?? params.isBounceReport,
    });
  }

  async processInboundEmail(
    params: ProcessInboundEmailInput
  ): Promise<ProcessInboundEmailResult> {
    const senderEmail = (params.senderEmail || '').trim().toLowerCase();
    const rawSubject = (params.rawSubject || '(No Subject)').trim();
    const rawBody = (params.rawBody || '').trim();
    const latestReplyText =
      params.latestReplyText?.trim() || extractLatestReplyText(rawBody);

    const messageKey = computeDurableMessageKey({
      messageId: params.messageId,
      uidValidity: params.uidValidity,
      uid: params.uid,
      senderEmail,
      subject: rawSubject,
      bodyText: rawBody,
    });

    // 1. Self-email guard
    const myImapUser = (process.env.IMAP_USER || '').trim().toLowerCase();
    const mySmtpUser = (process.env.SMTP_USER || '').trim().toLowerCase();
    const settings = await supabaseDataService.getSettings();
    const configuredSender = (settings.sender_email || '').trim().toLowerCase();

    if (
      senderEmail === myImapUser ||
      senderEmail === mySmtpUser ||
      (configuredSender && senderEmail === configuredSender)
    ) {
      return {
        status: 'self_ignored',
        analysis: { intent: 'SELF_IGNORE' },
        lead: null,
        isDuplicate: true,
        messageKey,
      };
    }

    // 2. Atomic message claim (prevents concurrent duplicate processing & deleted lead resurrection)
    const claim = await supabaseDataService.claimInboundMessage({
      messageKey,
      senderEmail,
      subject: rawSubject,
      rawBody,
    });

    if (!claim.claimed) {
      if (claim.reason === 'deleted') {
        return {
          status: 'deleted_ignored',
          analysis: { intent: 'DELETED_IGNORE' },
          lead: null,
          isDuplicate: true,
          isDeleted: true,
          messageKey,
        };
      }
      return {
        status: 'duplicate',
        analysis: { intent: claim.existingLead?.intent || 'DUPLICATE' },
        lead: claim.existingLead || null,
        isDuplicate: true,
        messageKey,
      };
    }

    try {
      // 3. Handle Bounce / DSN Notifications
      if (params.isBounce) {
        const bouncedAddr = (params.bouncedRecipient || '').trim().toLowerCase();
        if (bouncedAddr) {
          await supabaseDataService.cancelAgentActionsForRecipient(bouncedAddr, 'Rebond reçu.');
          await supabaseDataService.addSuppression({
            email: bouncedAddr,
            reason: 'hard_bounce',
            source: 'imap_dsn',
            notes: `Bounce DSN: ${rawSubject}`,
          });
          const logs = await supabaseDataService.getOutboundLogs();
          const matchingLog = logs.find(
            (l) => l.recipient_email?.toLowerCase() === bouncedAddr
          );
          if (matchingLog) {
            await supabaseDataService.updateOutboundLogStatus(matchingLog.id, {
              delivery_status: 'bounced',
              error_message: rawSubject,
            });
          }
        }
        await supabaseDataService.completeInboundMessage(messageKey, null);
        return {
          status: 'bounce_handled',
          analysis: { intent: 'IRRELEVANT', french_summary: 'Notification de rebond (bounce) traitée.' },
          lead: null,
          isDuplicate: false,
          messageKey,
        };
      }

      // Any real reply stops all pending follow-ups to this address.
      await supabaseDataService.cancelAgentActionsForRecipient(senderEmail, 'Le vendeur a répondu.');

      // 4. Match existing contractor in directory
      const existingCompany = await supabaseDataService.findCompanyByEmail(senderEmail);
      const companyName =
        params.companyName?.trim() ||
        existingCompany?.name ||
        senderEmail.split('@')[0] ||
        senderEmail;

      // A reply from a personal mailbox matches no company by email, but the
      // subject still names the company it answers. Use that company's
      // CURRENT record for the canton (and the dossier link) instead of
      // guessing from the reply text — "in Bern" must not file a Sion (VS)
      // company under BE.
      const subjectCompany = existingCompany
        ? null
        : matchCompanyFromSubject(
            rawSubject,
            await supabaseDataService.getCompanies()
          );
      const matchedCompany = existingCompany || subjectCompany;

      let canton = (params.canton?.trim() || matchedCompany?.canton || '').toUpperCase();
      if (!canton || canton === 'CH') {
        canton = inferCantonFromText(`${rawSubject} ${latestReplyText}`, 'CH');
      }

      // 5. A reply to an outbound email sent before the placeholder strip
      // guard existed (13 Nov 2026) can carry "Re: ... — {{company_name}}"
      // back in. Resolve it now, with the matched company name, so the
      // stored dossier subject never contains a literal {{...}} token.
      // (The dedup messageKey above still uses the raw subject, so a
      // re-processed copy of the same message is still recognised.)
      const cleanSubject = resolveSubjectPlaceholders(
        rawSubject,
        matchedCompany?.name || companyName
      );

      // 5. Analyze latest reply text with Gemini (with untrusted data boundaries & runtime validation)
      const rawAnalysis = await geminiService.analyzeReply(
        cleanSubject,
        latestReplyText || rawBody,
        senderEmail
      );
      // When Gemini was unavailable the summary is one identical generic line
      // for every seller. Personalize it here, where the seller is known.
      const analysis = {
        ...rawAnalysis,
        french_summary: personalizeUnavailableSummary(
          rawAnalysis.french_summary,
          rawAnalysis.contact_name || companyName,
          companyName
        ),
      };

      // 6. Route by Intent:
      // 6a. UNSUBSCRIBE -> Permanent durable suppression (even for unknown senders!)
      if (analysis.intent === 'UNSUBSCRIBE') {
        await supabaseDataService.addSuppression({
          email: senderEmail,
          reason: 'unsubscribe_reply',
          source: 'inbound_email',
          notes: `Reply: "${latestReplyText.slice(0, 120)}"`,
        });
        if (existingCompany) {
          await supabaseDataService.updateCompany(existingCompany.id, {
            unsubscribed: true,
          });
        }
        await supabaseDataService.completeInboundMessage(messageKey, null);
        return {
          status: 'unsubscribed',
          analysis,
          lead: null,
          isDuplicate: false,
          messageKey,
        };
      }

      // 6b. NOT_INTERESTED ("No machines right now") -> Record cooldown & stock_status, DO NOT permanently unsubscribe!
      if (analysis.intent === 'NOT_INTERESTED') {
        if (existingCompany) {
          await supabaseDataService.updateCompany(existingCompany.id, {
            stock_status: 'no_stock_temporarily',
            last_contacted_at: new Date().toISOString(),
          });
        }
        // Genuine human reply ("no machines right now"): Karim wants a ping
        // on every reply, even a decline. No lead exists to stamp, and the
        // atomic message claim above prevents double-alerting on reprocess.
        const telegramResult = await telegramService
          .sendReplyNotification({
            kind: 'reply',
            companyName,
            canton,
            senderName: analysis.contact_name || undefined,
            senderEmail,
            summary: analysis.french_summary,
            intent: analysis.intent,
            machinery: analysis.machinery_detected || [],
          })
          .catch((err: any) => ({ success: false, error: err?.message || 'Telegram failed' }));
        await supabaseDataService.completeInboundMessage(messageKey, null);
        return {
          status: 'not_interested_cooldown',
          analysis,
          lead: null,
          telegram: telegramResult,
          isDuplicate: false,
          messageKey,
        };
      }

      // 6c. OUT_OF_OFFICE or IRRELEVANT -> Mark processed, do not create deal lead
      if (analysis.intent === 'OUT_OF_OFFICE' || analysis.intent === 'IRRELEVANT') {
        await supabaseDataService.completeInboundMessage(messageKey, null);
        return {
          status: analysis.intent === 'OUT_OF_OFFICE' ? 'out_of_office' : 'irrelevant',
          analysis,
          lead: null,
          isDuplicate: false,
          messageKey,
        };
      }

      // A reply without an explicitly identified machine is useful, but it is
      // not a deal yet. Keep it in the review inbox rather than inventing a
      // generic "Machine de chantier" dossier with made-up pricing signals.
      const isReviewInbox =
        analysis.intent !== 'HOT_LEAD' ||
        Boolean(analysis.needs_review) ||
        (analysis.machinery_detected || []).length === 0;

      // 6d. Persist the reply. Only confirmed equipment offers continue to CRM enrichment.
      if (existingCompany) {
        await supabaseDataService.updateCompany(existingCompany.id, {
          stock_status: 'active_seller',
        });
      }

      const createdLead = await supabaseDataService.createLead({
        company_id: matchedCompany?.id || null,
        company_name: companyName,
        canton,
        sender_email: senderEmail,
        raw_subject: cleanSubject,
        raw_body: rawBody,
        latest_reply_text: latestReplyText,
        intent: analysis.intent,
        machinery_detected: analysis.machinery_detected || [],
        contact_name:
          analysis.contact_name ||
          existingCompany?.contact_person ||
          companyName ||
          senderEmail,
        contact_phone: analysis.contact_phone || existingCompany?.phone || null,
        lead_status: 'new',
        ai_summary: analysis.french_summary,
        match_score:
          analysis.equipment_fit_score ?? Math.round((analysis.confidence || 0.9) * 100),
        classification_confidence: analysis.confidence,
        equipment_fit_score: analysis.equipment_fit_score,
        needs_review: Boolean(analysis.needs_review),
        is_review_inbox: isReviewInbox,
        message_id: messageKey,
        in_reply_to: params.inReplyTo || null,
        references: params.references || [],
      });

      if (isReviewInbox) {
        // Vague/ambiguous seller reply: still alert (Karim, 16 Dec 2026 —
        // "alert me on every reply"). Previously this returned silently and
        // nobody knew until they opened the app. Dedupe: the atomic message
        // claim prevents reprocessing; telegram_notified_at records the send.
        const telegramResult = createdLead.telegram_notified_at
          ? { success: true, alreadyNotified: true }
          : await telegramService
              .sendReplyNotification({
                kind: 'review',
                leadId: createdLead.id,
                companyName,
                canton,
                senderName: analysis.contact_name || undefined,
                senderEmail,
                summary: analysis.french_summary,
                intent: analysis.intent,
                machinery: analysis.machinery_detected || [],
                askingPrice: analysis.machinery_detected?.[0]?.asking_price || undefined,
                imageUrls: (createdLead as any).seller_photos || [],
              })
              .catch((err: any) => ({ success: false, error: err?.message || 'Telegram failed' }));
        if (!(telegramResult as any).alreadyNotified) {
          await supabaseDataService.updateLead(createdLead.id, {
            telegram_notified_at: telegramResult.success ? new Date().toISOString() : null,
            telegram_error: telegramResult.success
              ? null
              : (telegramResult as any).error || 'Telegram failed',
          });
        }
        await webPushService.notifyNewLead(createdLead).catch((error) =>
          console.warn('[Web Push] Could not notify about review reply:', error?.message || error)
        );
        await supabaseDataService.completeInboundMessage(messageKey, createdLead.id);
        return {
          status: 'needs_review',
          analysis,
          lead: createdLead,
          telegram: telegramResult,
          isDuplicate: false,
          messageKey,
        };
      }

      const enrichedLead = await dealIntelligenceService.enrichLead(createdLead);
      await supabaseDataService.updateLead(createdLead.id, enrichedLead);

      if (enrichedLead.qualification_draft && enrichedLead.qualification_subject) {
        await agentOrchestrator.scheduleQualification(
          enrichedLead.id,
          enrichedLead.sender_email,
          enrichedLead.qualification_subject,
          enrichedLead.qualification_draft
        );
      }

      if (enrichedLead.watchlist_matches?.length) {
        const settingsNow = await supabaseDataService.getSettings();
        if (settingsNow.feature_controls.watchlists !== 'off') {
          await supabaseDataService.createAgentAction({
            type: 'watchlist_match',
            status: 'completed',
            lead_id: enrichedLead.id,
            recipient_email: enrichedLead.sender_email,
            title: `Machine trouvée · ${enrichedLead.watchlist_matches.join(', ')}`,
            reason: 'Cette machine respecte une liste de recherche active.',
            rule: 'Comparer le type, le canton, l’année, les heures et le prix.',
            payload: { matches: enrichedLead.watchlist_matches },
            scheduled_for: new Date().toISOString(),
            completed_at: new Date().toISOString(),
          });
        }
      }

      // 7. Send Telegram notification for HOT_LEAD (and record attempt on lead)
      let telegramResult: any = null;
      if (
        analysis.intent === 'HOT_LEAD' &&
        !analysis.needs_review
      ) {
        telegramResult = await telegramService.sendDealNotification({
          leadId: enrichedLead.id,
          companyName,
          canton,
          machinery: analysis.machinery_detected,
          askingPrice: analysis.machinery_detected[0]?.asking_price || undefined,
          sellerName: analysis.contact_name || companyName,
          sellerPhone: analysis.contact_phone || existingCompany?.phone || undefined,
          sellerEmail: senderEmail,
          summary: analysis.french_summary,
          imageUrls: (enrichedLead as any).seller_photos || (createdLead as any).seller_photos || [],
        });

        await supabaseDataService.updateLead(enrichedLead.id, {
          telegram_notified_at: telegramResult.success ? new Date().toISOString() : null,
          telegram_error: telegramResult.success ? null : telegramResult.error || 'Telegram failed',
        });
      }

      // Native PWA alert: delivered by the browser even if the app is closed.
      // Never let a notification provider issue prevent persistence of the reply.
      await webPushService.notifyNewLead(enrichedLead).catch((error) =>
        console.warn('[Web Push] Could not notify about new lead:', error?.message || error)
      );

      await supabaseDataService.completeInboundMessage(messageKey, enrichedLead.id);

      return {
        status: 'processed',
        analysis,
        lead: enrichedLead,
        telegram: telegramResult,
        isDuplicate: false,
        messageKey,
      };
    } catch (err: any) {
      await supabaseDataService.failInboundMessage(
        messageKey,
        err?.message || 'Inbound processing failed'
      );
      throw err;
    }
  }
}

export const inboundService = new InboundProcessingService();
