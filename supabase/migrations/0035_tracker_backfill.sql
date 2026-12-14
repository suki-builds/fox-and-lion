-- Defence Tech Tracker: backfill (history before the pipeline started).
-- tracker_sources.backfill marks items collected by the backfill, so the events
-- made from them are flagged as backfilled: they appear in the tracker and on
-- company pages, but never get an article, and their companies are left out of
-- the daily email (review them in bulk instead; see the checklist).
--
-- Run after 0034_tracker_gov_cursor.sql, in the Supabase SQL Editor.

alter table tracker_sources add column if not exists backfill boolean not null default false;
