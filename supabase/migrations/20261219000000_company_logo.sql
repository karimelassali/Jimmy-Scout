-- Company logos (19 Dec 2026): every fetched company carries the real logo
-- scraped from its own website, shown in Targets and expandable on click.
-- Idempotent. The app also persists logo_url in the state file and only
-- writes this column when it exists, so deploying before applying this
-- migration loses nothing.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE discovery_records ADD COLUMN IF NOT EXISTS logo_url TEXT;
