-- A short headline for each tracker event, shown in the tracker table. Rows
-- without one show the source's headline instead. Run in the Supabase SQL
-- editor before publishing the new table.
alter table tracker_events add column if not exists headline text;

create or replace view tracker_public_events as
select
  e.id,
  case when c.sanctioned then null else e.event_date end as event_date,
  c.name as company_name,
  case when c.sanctioned or c.status <> 'approved' then null else c.slug end as company_slug,
  c.hq_country as country,
  case when c.sanctioned then null else c.sector end as sector,
  case when c.sanctioned then null else e.type end as type,
  case when c.sanctioned then null else e.subtype end as subtype,
  case when c.sanctioned then null else e.amount end as amount,
  case when c.sanctioned then null else e.currency end as currency,
  case when c.sanctioned then null else e.amount_is_ceiling end as amount_is_ceiling,
  case when c.sanctioned then null else e.amount_normalised end as amount_normalised,
  case when c.sanctioned then null else (
    select jsonb_agg(jsonb_build_object('name', p.name, 'role', p.role) order by p.name)
    from tracker_event_parties p where p.event_id = e.id
  ) end as parties,
  c.sanctioned as sanctioned,
  -- The best-ranked source for the row's link (never a lead).
  case when c.sanctioned then null else (
    select s.url from tracker_sources s
    where s.event_id = e.id and s.rank <= 5 and s.status <> 'dropped'
    order by s.rank, s.published_at nulls last limit 1
  ) end as source_url,
  case when c.sanctioned then null else (
    select s.title_en from tracker_sources s
    where s.event_id = e.id and s.rank <= 5 and s.status <> 'dropped'
    order by s.rank, s.published_at nulls last limit 1
  ) end as source_title,
  -- Lower-case text the tracker's search box matches against: the company and
  -- the investors or counterparties (the company name only for sanctioned rows).
  lower(c.name || case when c.sanctioned then '' else coalesce((
    select ' ' || string_agg(p.name, ' ') from tracker_event_parties p where p.event_id = e.id
  ), '') end) as search_text,
  case when c.sanctioned then null else e.headline end as headline
from tracker_events e
join tracker_companies c on c.id = e.company_id
where e.visibility = 'visible'
  and not e.held
  and not e.has_blocked_region_party
  and coalesce(c.hq_country, '') not in ('RU', 'BY')
  and c.relevance in ('core', 'prime');
