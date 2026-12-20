-- Gemini upgrades (20 Dec 2026). Code works BEFORE this is applied:
-- enrichment lives in the persisted state file; these columns/tables are
-- the SQL mirror once Karim applies the migration in Supabase.
alter table companies add column if not exists phone_source_url text;
alter table companies add column if not exists opening_hours jsonb;
alter table companies add column if not exists call_logs jsonb default '[]'::jsonb;
alter table companies add column if not exists fleet jsonb default '[]'::jsonb;
alter table companies add column if not exists gallery jsonb default '[]'::jsonb;
alter table companies add column if not exists contacts jsonb default '[]'::jsonb;
alter table companies add column if not exists latitude double precision;
alter table companies add column if not exists longitude double precision;
alter table agent_settings add column if not exists agent_discovery_active boolean;
alter table agent_settings add column if not exists internal_discovery_active boolean;
create table if not exists opportunities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid, company_name text not null, canton text,
  machine text not null, signal text not null, source_url text not null,
  published_at timestamptz, detected_at timestamptz not null default now(),
  price_chf numeric, price_raw text, status text not null default 'new',
  evidence text, created_at timestamptz not null default now(),
  unique (company_name, machine, source_url)
);
create table if not exists market_listings (
  id uuid primary key default gen_random_uuid(),
  brand text not null, model text not null, year int, hours int,
  asking_price_chf numeric not null, location text, canton text,
  listed_at timestamptz, condition text, source_url text,
  created_at timestamptz not null default now()
);
