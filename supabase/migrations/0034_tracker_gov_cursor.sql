-- Defence Tech Tracker: government notice feeds.
-- tracker_source_state.cursor remembers how far each notice API (UK Contracts
-- Finder, EU TED) has been read, so each call asks only for what is new.
--
-- Run after 0033_tracker_alerts.sql, in the Supabase SQL Editor.

alter table tracker_source_state add column if not exists cursor text;
