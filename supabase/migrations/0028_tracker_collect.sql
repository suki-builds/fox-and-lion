-- Defence Tech Tracker, stage 1 (collect and filter): two small additions.
--
-- tracker_sources gains the item's original title and a short feed snippet.
-- The snippet exists only so the extraction step can read the item; it is
-- cleared as soon as extraction has run (and is never set on items the free
-- filter drops), so no source text is kept - only facts, headlines and links.
--
-- tracker_source_state remembers when each source was last polled, so each
-- scheduled call can take the stalest few sources and fit within a
-- serverless time limit, and so a feed that keeps failing is visible.
--
-- Run after 0027_tracker_foundation.sql, in the Supabase SQL Editor - same as
-- every other file in this folder.

alter table tracker_sources
  add column if not exists title_original text,
  add column if not exists snippet text;

create table if not exists tracker_source_state (
  source_key text primary key,           -- e.g. 'breaking-defense' or 'bluesky:handle'
  last_polled_at timestamptz,
  last_status text check (last_status in ('ok', 'failed')),
  last_error text,
  consecutive_failures int not null default 0,
  items_last_run int not null default 0
);

alter table tracker_source_state enable row level security;
revoke all on tracker_source_state from anon, authenticated;
