# Jimmy Scout

Jimmy Scout (JimiScout BTP) is a web app for **Jimi Export (Switzerland)**. It finds Swiss
construction firms, sends outreach emails in French / German / Italian, reads the replies,
uses Gemini to spot real machinery deals, and alerts via Telegram on hot leads.

Stack: React + Vite frontend, Express server (`server.ts`), Supabase (Postgres) as the
database, BullMQ/Redis optional, Infomaniak SMTP/IMAP, Telegram bot, Gemini AI triage.

> **Outreach is OFF by default.** The agent starts paused (`is_active = false` in the
> seed and in the code defaults). Nothing is sent until the owner flips the master
> switch on in the dashboard, after the sender details have been filled in.

## Run locally

```bash
npm install
cp .env.example .env   # fill in the real values, never commit .env
npm run dev            # dashboard + API on http://localhost:3000
```

`npm run dev` / `npm run start` also starts the background loops (outbound, discovery,
orchestrator, IMAP polling) inside the same process. Do **not** also run `npm run worker`
at the same time — see "Worker" below.

Useful commands:

```bash
npm run build   # vite build (frontend)
npm run lint    # tsc --noEmit
npm test        # node:test suites in tests/
```

## Required environment variables

Copy `.env.example` and fill in the real values. The full list, with how to
generate/set each one, is in `RAILWAY_DEPLOYMENT.md`.

| Variable | Needed for |
| --- | --- |
| `JIMISCOUT_ADMIN_TOKEN` | **Required in production.** Owner login for the dashboard/API. Without it, the server refuses admin requests in production. Generate with `openssl rand -hex 32` and set it in Railway — never commit it. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase database (required; the server refuses to start in production without them). |
| `GEMINI_API_KEY` | Gemini reply triage + business-card OCR. `GEMINI_MODEL` defaults to `gemini-3.8-flash` (see below). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Outbound mail (Infomaniak). |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | Inbound reply polling. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CLIENT_CHAT_ID` | Hot-lead Telegram alerts. |
| `GOOGLE_PLACES_API_KEY`, `FOURSQUARE_API_KEY`, `OSM_OVERPASS_URL` | Company discovery (at least one provider). |
| `ZEFIX_USERNAME`, `ZEFIX_PASSWORD` | Optional Zefix register verification. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Optional browser push. Generate once with `npx web-push generate-vapid-keys`. Leave both empty to disable push. |
| `REDIS_URL` | Optional BullMQ queue workers. Leave unset to run in direct scheduler + IMAP mode. |
| `WEBHOOK_SECRET` | Optional HMAC secret for `/api/webhooks/imap`. If unset, webhook calls fall back to admin auth. |

Do **not** set `JIMISCOUT_SAFE_PREVIEW=true` on Railway — it makes the live app
read-only and blocks all sends.

## How to pause / resume

- Dashboard → master switch (top-right). Paused = no outreach, no internal
  discovery and no email actions. The daily Telegram résumé is the one
  exception: it still follows its own Auto / approval / off setting while
  Jimmy is paused.
- The seed data (`supabase/seed.sql`) ships paused, with `[CLIENT NAME]` /
  `[CLIENT PHONE]` placeholders for the sender. Fill in the real buyer name and
  phone in Settings before the first real run.

## Worker

There are two ways to run the background loops, and only one may run at a time:

- **Web server (the Railway setup):** `npm run start` — `server.ts` serves the
  dashboard/API **and** runs the outbound, discovery, orchestrator and IMAP loops.
  This is what Railway runs (Dockerfile `CMD ["npm", "run", "start"]`, one replica).
- **Standalone worker:** `npm run worker` (`apps/worker/src/index.ts`) — refuses to
  start unless `JIMISCOUT_STANDALONE_WORKER=true` is set, and must never run
  alongside the web server. Its only unique job is the BullMQ queue workers, which
  need `REDIS_URL`. Outbound/inbound also have atomic Supabase claims, but that is
  a safety net, not a reason to run both.

## Gemini model

The triage chain is `gemini-3.8-flash` → `gemini-flash-latest` →
`gemini-3.5-flash-lite` (`apps/worker/src/services/gemini.service.ts`,
`GEMINI_MODEL_CHAIN`). `gemini-3.8-flash` is the current stable Flash model
(Google model list, Dec 2026). Do not use `gemini-2.5-flash` — it is deprecated
and Google auto-routes it to `gemini-3.5-flash-lite`. If every model fails, a
reply is kept as a manual-review dossier (`NEEDS_REVIEW`) instead of being
retried forever; the failure is logged with the models tried and the last error.

## Deploy

Railway, one web service, branch `main`, Dockerfile builder, one replica
(required — two replicas would duplicate scheduled work). See
`RAILWAY_DEPLOYMENT.md`. After deploy, check `/api/health` returns
`status: "ok"` and `/api/auth/session` returns `authRequired: true` once
`JIMISCOUT_ADMIN_TOKEN` is set.

## Docs

- `GUIDE.md` — operator guide (7 bottom tabs + Guide screen; see that file).
- `RAILWAY_DEPLOYMENT.md` — production deployment + env var list.
- `AGENTS.md` — guidance for AI coding agents (Astryx UI workflow).

## Gemini upgrades (20 Dec 2026, branch feat/gemini-upgrades)

Accueil / Entreprises / Affaires / Plus (4 tabs; Dossiers, Envoyés, Scanner,
Zefix, Réglages, Guide, Portail vendeur live under Plus/Affaires).
Per company: Appeler (tel:), call outcome/notes/callback reminders, opening
hours, machinery fleet + gallery, decision makers, prospect score, Leaflet
map (verified coordinates only). Affaires: selling-opportunity radar, profit
calculator (saveable per dossier), market asking-price comparison.
Seller portal: `/?tab=portal` (FR/DE/IT, no account, honeypot + rate limit,
creates a dossier). Enrichment backfill: startup + throttled on
`GET /api/companies` + `POST /api/companies/backfill-enrichment`; fills only
empty fields from the firm's own site, manual corrections win.
Discovery flags split: `agent_discovery_active` (Monty hunt briefing) vs
`internal_discovery_active` (Foursquare/OSM loop); both fall back to legacy
`discovery_active`. Optional named admin tokens:
`JIMISCOUT_ADMIN_TOKENS="karim:…,mimo:…"` (additive; shared token still works).
Agent API candidates now accept `phone` (+`phone_source_url`), `opening_hours`,
`fleet[]`, `gallery[]`, `contacts[]`, `latitude/longitude`; briefing rules
request them. New agent endpoints: `POST /api/agent/opportunities`,
`POST /api/agent/market-listings`. Migration
`supabase/migrations/20261220000000_gemini_upgrades.sql` is optional at deploy
(state-file persistence first, SQL mirror after applying it).
