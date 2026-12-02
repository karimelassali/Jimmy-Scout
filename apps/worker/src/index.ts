import { Worker } from 'bullmq';
import { getRedisConfig } from './config/redis.ts';
import { OUTBOUND_QUEUE_NAME, OutboundJobPayload } from './queues/outbound.queue.ts';
import { INBOUND_QUEUE_NAME, InboundJobPayload } from './queues/inbound.queue.ts';
import { processDispatchOutboundJob } from './jobs/dispatch-outbound.job.ts';
import { processInboundJob } from './jobs/process-inbound.job.ts';
import { imapService } from './services/imap.service.ts';
import { inboundService } from './services/inbound.service.ts';
import { outboundScheduler } from './services/outbound-scheduler.service.ts';
import { companyDiscoveryService } from './services/company-discovery.service.ts';
import { agentOrchestrator } from './services/agent-orchestrator.service.ts';
import { isSwissBusinessHours } from './scheduler.ts';

console.log('========================================================');
console.log('⚡ JimiScout 24/7 Persistent Daemon Worker');
console.log('🇨🇭 Swiss Working Hours Enforcement: 08:30-17:00 Europe/Zurich, Mon-Fri');
console.log(
  `⏱️ Current status in Switzerland: ${
    isSwissBusinessHours() ? '🟢 OPEN (In-Window)' : '🌙 CLOSED (Paused/Standby)'
  }`
);
console.log('========================================================');

export function startWorker() {
  // SAFETY (Dec 2026): the web server (server.ts, `npm run start`, the
  // Railway service) already runs these exact loops — outbound, discovery,
  // orchestrator and IMAP polling. This standalone worker is NOT started
  // by Railway: the Dockerfile runs `npm run start`, there is no root
  // Procfile and no worker service. Running this file alongside the web
  // server would run every loop twice. Outbound/inbound do have atomic
  // Supabase claims that mitigate double-sending, but do not rely on
  // that — refuse to start unless explicitly opted in, and never run it
  // at the same time as the web server. Its only unique job is the
  // BullMQ queue workers below, which need REDIS_URL to do anything.
  if (process.env.JIMISCOUT_STANDALONE_WORKER !== 'true') {
    console.error(
      '[Worker] Refusing to start: the web server already runs the outbound, discovery, orchestrator and IMAP loops. ' +
        'Set JIMISCOUT_STANDALONE_WORKER=true only to run this worker INSTEAD of the web server, never alongside it.'
    );
    process.exitCode = 1;
    return;
  }

  // 1. Start the autonomous outbound scheduler loop (checks Swiss hours, jitter & quota)
  outboundScheduler.startDaemonLoop(60_000);

  // 1b. Search one canton/keyword slice at a time and respect the persisted interval/limit.
  companyDiscoveryService.startDaemonLoop(5 * 60_000);
  agentOrchestrator.startDaemonLoop(60_000);

  // 2. Start IMAP inbox polling with post-processing \Seen guarantees
  imapService.startPolling(async (raw) => {
    console.log(`[Worker:IMAP] Incoming message detected from ${raw.senderEmail}`);
    await inboundService.processInboundMessage({
      senderEmail: raw.senderEmail,
      companyName: raw.senderName,
      rawSubject: raw.subject,
      rawBody: raw.bodyText,
      latestReplyText: raw.latestReplyText,
      messageId: raw.messageId,
      inReplyTo: raw.inReplyTo,
      references: raw.references,
      imapUid: raw.uid,
      uidValidity: raw.uidValidity,
      receivedAt: raw.receivedAt.toISOString(),
      isBounce: raw.isBounce ?? raw.isBounceReport,
      bouncedRecipient: raw.bouncedRecipient,
      source: 'imap',
    });
  });

  // 3. Optional BullMQ workers when Redis is configured
  if (process.env.REDIS_URL) {
    try {
      const outboundWorker = new Worker<OutboundJobPayload>(
        OUTBOUND_QUEUE_NAME,
        async (job) => processDispatchOutboundJob(job),
        getRedisConfig()
      );

      const inboundWorker = new Worker<InboundJobPayload>(
        INBOUND_QUEUE_NAME,
        async (job) => processInboundJob(job),
        getRedisConfig()
      );

      outboundWorker.on('completed', (job) => {
        console.log(`[Worker] Outbound job ${job.id} completed.`);
      });

      outboundWorker.on('error', (err) => {
        console.warn('[Worker:Outbound] Redis connection notice:', err.message);
      });

      inboundWorker.on('completed', (job) => {
        console.log(`[Worker] Inbound job ${job.id} completed.`);
      });

      inboundWorker.on('error', (err) => {
        console.warn('[Worker:Inbound] Redis connection notice:', err.message);
      });

      console.log('[Worker] BullMQ Outbound and Inbound queue workers initialized.');
    } catch (err: any) {
      console.warn('[Worker] BullMQ initialization skipped:', err?.message);
    }
  } else {
    console.log('[Worker] Running in direct scheduler + IMAP daemon mode (REDIS_URL not set).');
  }
}

startWorker();
