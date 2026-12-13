-- Defence Tech Tracker, stage 4 (article writer): bookkeeping and the queue.
--
-- tracker_articles gains facts_hash (a fingerprint of the facts the text was
-- written from, so a change can be spotted), hold_reason, written_at and model.
-- Article status: 'draft' = written, waiting for its event to be cleared (this is
-- what shadow mode produces); 'held' = needs a person (failed style checks, or
-- withdrawn); 'published'. To publish a held article yourself:
--   update tracker_articles set status = 'published', published_at = now(),
--     update_until = now() + interval '3 days' where slug = '...';
--
-- tracker_article_queue is the one place that decides which events get an
-- article. It is private (the site reads tracker_public_articles). An event is
-- eligible when it is visible, has a European party, no Russian or Belarusian
-- party, an unsanctioned in-scope company outside Russia and Belarus, was not
-- backfilled, and passes the contract rule: a contract or framework agreement
-- needs a value of at least about GBP 1m (1,300,000 USD here), or a company
-- classed as core defence tech. That floor is a proposal; to change it,
-- re-run this view with a different number.
-- draftable: events held only because of shadow mode or missing sanctions
-- lists still get a draft, so the review email has text to show; events held
-- for any other reason do not (no point spending on them yet).
--
-- Run after 0031_tracker_sanctions.sql, in the Supabase SQL Editor.

alter table tracker_articles
  add column if not exists facts_hash text,
  add column if not exists hold_reason text,
  add column if not exists written_at timestamptz not null default now(),
  add column if not exists model text;

create or replace view tracker_article_queue as
select
  e.id as event_id,
  e.type, e.subtype, e.held, e.held_reason, e.has_uk_party,
  e.created_at as event_created_at,
  e.updated_at as event_updated_at,
  (
    e.visibility = 'visible'
    and e.has_european_party
    and not e.has_blocked_region_party
    and not e.backfilled
    and not c.sanctioned
    and c.relevance in ('core', 'prime')
    and coalesce(c.hq_country, '') not in ('RU', 'BY')
    and (e.subtype is null
         or e.subtype not in ('contract', 'framework_agreement')
         or c.relevance = 'core'
         or coalesce(e.amount_normalised, 0) >= 1300000)
  ) as eligible,
  (
    not e.held
    or e.held_reason ~ '^(shadow mode|sanctions lists not loaded)(; (shadow mode|sanctions lists not loaded))*$'
  ) as draftable,
  a.id as article_id,
  a.slug,
  a.status as article_status,
  a.published_at,
  a.update_until,
  a.facts_hash,
  (a.id is not null and e.updated_at > a.written_at) as event_changed
from tracker_events e
join tracker_companies c on c.id = e.company_id
left join tracker_articles a on a.event_id = e.id;

revoke all on tracker_article_queue from anon, authenticated;
