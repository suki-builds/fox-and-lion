-- Defence Tech Tracker: alert bookkeeping and approval lookups.
--
-- tracker_alerts remembers which failure alerts have been emailed, so the same
-- problem is repeated at most every 12 hours instead of every check.
-- An index on tracker_approvals speeds up "is there still a live link for this item".
--
-- Run after 0032_tracker_articles.sql, in the Supabase SQL Editor.

create table if not exists tracker_alerts (
  key text primary key,                  -- e.g. 'run-failed:extract', 'stalled:collect', 'capped:2026-12'
  first_sent_at timestamptz not null default now(),
  last_sent_at timestamptz not null default now(),
  times_sent int not null default 1
);
alter table tracker_alerts enable row level security;
revoke all on tracker_alerts from anon, authenticated;

create index if not exists tracker_approvals_target_idx on tracker_approvals (target_type, target_id);
