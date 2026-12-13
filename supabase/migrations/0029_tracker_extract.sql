-- Defence Tech Tracker, stage 2 (extraction): bookkeeping columns.
--
-- tracker_sources
--   extraction_attempts   a bad model answer is retried up to 3 times, then the item is dropped
--   extract_claimed_at    set when a call takes an item, so two overlapping calls never read
--                         the same one; a claim older than 10 minutes is treated as abandoned
--   extraction_error      last problem seen, for debugging
--   extracted_at          when the facts were stored
-- tracker_runs
--   stage                 which stage the row belongs to ('collect' or 'extract')
--
-- The monthly cost cap is checked against the sum of tracker_runs.dollars for the
-- current month, so no new table is needed.
--
-- Run after 0028_tracker_collect.sql, in the Supabase SQL Editor.

alter table tracker_sources
  add column if not exists extraction_attempts smallint not null default 0,
  add column if not exists extract_claimed_at timestamptz,
  add column if not exists extraction_error text,
  add column if not exists extracted_at timestamptz;

alter table tracker_runs
  add column if not exists stage text not null default 'collect';

create index if not exists tracker_sources_extract_queue_idx
  on tracker_sources (fetched_at) where status = 'new';

create index if not exists tracker_runs_month_idx on tracker_runs (started_at, stage);
