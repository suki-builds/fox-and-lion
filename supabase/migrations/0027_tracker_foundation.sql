-- Defence Tech Tracker: tables, locks and public views.
--
-- The tracker stores structured funding and deal data, plus the articles the
-- tracker writes about it. Tracker articles reuse the existing 'news' post
-- type for comments, votes and views (keyed by their slug), so nothing in
-- 0001-0026 changes. The pipeline must check each new article slug against
-- the Prismic news uids before inserting, so a slug never collides with a
-- human-written post.
--
-- Access model:
--   * Every table is private: RLS on, no policies, and anon/authenticated
--     privileges revoked. Only the service role (the pipeline, server-only)
--     and the SQL Editor can touch them.
--   * The public site reads through the tracker_public_* views below. Those
--     views already hide Russian and Belarusian rows, strip sanctioned
--     companies down to name, country and a flag, and never expose leads
--     (social posts) as sources.
--   * Locked fields: any column edited by hand (SQL Editor / Studio, i.e. not
--     the service role) is added to that row's locked_fields, and the
--     database itself reverts any later service-role write to a locked
--     column. The pipeline cannot overwrite a correction even if it tries.
--
-- Run after 0026_guest_comments.sql, in the Supabase SQL Editor - same as
-- every other file in this folder.

-- ---------------------------------------------------------------------------
-- Companies
-- ---------------------------------------------------------------------------

create table if not exists tracker_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  hq_country text,                       -- ISO 3166-1 alpha-2, e.g. 'GB'
  is_europe boolean not null default false,
  sector text,
  founded_year int check (founded_year between 1800 and 2100),
  founders text[] not null default '{}',
  website text,
  description text,
  relevance text not null default 'review'
    check (relevance in ('core', 'prime', 'out_of_scope', 'review')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  sanctioned boolean not null default false,
  sanctioned_lists text[] not null default '{}',
  locked_fields text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists tracker_company_aliases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references tracker_companies(id) on delete cascade,
  alias text not null
);
create unique index if not exists tracker_company_aliases_alias_key
  on tracker_company_aliases (lower(alias));
create index if not exists tracker_company_aliases_company_idx
  on tracker_company_aliases (company_id);

-- ---------------------------------------------------------------------------
-- Events (one funding round or deal) and the parties on them
-- ---------------------------------------------------------------------------

create table if not exists tracker_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references tracker_companies(id) on delete cascade,
  type text not null check (type in ('funding', 'deal')),
  subtype text,                          -- pre_seed, seed, series_a, grant, debt, contract, partnership, mou, acquisition, export_order ...
  amount numeric,
  currency text check (currency is null or char_length(currency) = 3),
  amount_is_ceiling boolean not null default false,   -- "up to" wording
  amount_normalised numeric,             -- USD at the event date; sorting and totals only
  event_date date,
  contract_ref text,                     -- notice or contract id, used to keep distinct events apart
  has_european_party boolean not null default false,
  has_uk_party boolean not null default false,
  has_blocked_region_party boolean not null default false,  -- Russian or Belarusian party
  visibility text not null default 'visible' check (visibility in ('visible', 'hidden')),
  held boolean not null default false,
  held_reason text,
  confidence numeric check (confidence is null or confidence between 0 and 1),
  backfilled boolean not null default false,
  locked_fields text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tracker_events_company_idx on tracker_events (company_id, event_date desc);
create index if not exists tracker_events_date_idx on tracker_events (event_date desc);
create index if not exists tracker_events_match_idx on tracker_events (company_id, type, event_date);

create table if not exists tracker_event_parties (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references tracker_events(id) on delete cascade,
  company_id uuid references tracker_companies(id) on delete set null,
  name text not null,
  role text not null check (role in
    ('investor', 'lead_investor', 'customer', 'counterparty', 'acquirer', 'target', 'supplier')),
  hq_country text
);
create index if not exists tracker_event_parties_event_idx on tracker_event_parties (event_id);

-- ---------------------------------------------------------------------------
-- Sources. One row per report seen, matched to an event once there is one.
-- rank: 1 company/investor release, 2 government notice, 3 trade press,
-- 4 general press, 5 aggregator, 6 lead (social post or newsletter).
-- Leads are never shown or cited publicly. Only extracted facts are kept,
-- never source or newsletter text.
-- ---------------------------------------------------------------------------

create table if not exists tracker_sources (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references tracker_events(id) on delete set null,
  url text not null unique,
  title_en text,
  outlet text,
  platform text,                         -- null for the open web; 'bluesky', 'mastodon', 'telegram', 'newsletter', 'tip' ...
  rank smallint not null check (rank between 1 and 6),
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  extracted_facts jsonb,
  status text not null default 'new'
    check (status in ('new', 'extracted', 'matched', 'dropped', 'pending_confirmation', 'expired')),
  lead_expires_at timestamptz            -- leads wait up to 3 days for a ranked source
);
create index if not exists tracker_sources_event_idx on tracker_sources (event_id);
create index if not exists tracker_sources_status_idx on tracker_sources (status, fetched_at);

create table if not exists tracker_tracked_accounts (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  handle text not null,
  active boolean not null default true,
  unique (platform, handle)
);

-- ---------------------------------------------------------------------------
-- Articles and tags
-- ---------------------------------------------------------------------------

create table if not exists tracker_tags (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  label text not null unique
);
-- Must match lib/tags.js.
insert into tracker_tags (slug, label) values
  ('funding-and-finance', 'Funding and Finance'),
  ('deals', 'Deals')
on conflict (slug) do nothing;

create table if not exists tracker_articles (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references tracker_events(id) on delete cascade,
  slug text not null unique,             -- also the post_uid for comments/votes/views, post_type 'news'
  title text not null,
  seo_title text,
  seo_description text,
  bullets text[] not null default '{}',
  body text,
  byline text not null default 'Fox and Lion Funding Desk',
  status text not null default 'draft' check (status in ('draft', 'held', 'published')),
  published_at timestamptz,
  update_until timestamptz,              -- automatic updates stop here; corrections can still override
  is_updated boolean not null default false,
  update_note text,
  locked_fields text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tracker_articles_published_idx
  on tracker_articles (published_at desc) where status = 'published';

create table if not exists tracker_article_tags (
  article_id uuid not null references tracker_articles(id) on delete cascade,
  tag_id uuid not null references tracker_tags(id) on delete cascade,
  primary key (article_id, tag_id)
);

-- ---------------------------------------------------------------------------
-- Approvals, claims, sanctions, runs and audit
-- ---------------------------------------------------------------------------

-- Approval links. Only a hash of the token is stored; the email link opens a
-- confirmation page, and only a button press there consumes the token.
create table if not exists tracker_approvals (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  action text not null check (action in ('approve', 'reject')),
  target_type text not null check (target_type in ('company', 'article', 'event', 'claim')),
  target_id uuid not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists tracker_company_claims (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references tracker_companies(id) on delete cascade,
  claimant_email text not null,
  domain_matches boolean not null default false,
  suggested_changes jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create table if not exists tracker_sanctions_entries (
  id uuid primary key default gen_random_uuid(),
  list_name text not null,               -- 'uk', 'ofac', 'bis', 'eu'
  name text not null,
  aliases text[] not null default '{}',
  refreshed_at timestamptz not null default now()
);
create index if not exists tracker_sanctions_name_idx on tracker_sanctions_entries (lower(name));

create table if not exists tracker_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'capped')),
  items_seen int not null default 0,
  items_extracted int not null default 0,
  articles_published int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  dollars numeric(10, 4) not null default 0,
  error text
);
create index if not exists tracker_runs_started_idx on tracker_runs (started_at desc);

-- Batch progress, so a run split across several short scheduled calls can resume.
create table if not exists tracker_jobs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references tracker_runs(id) on delete cascade,
  kind text not null,                    -- 'collect', 'extract', 'write', 'backfill' ...
  cursor jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  updated_at timestamptz not null default now()
);

create table if not exists tracker_audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid,
  changed_by text not null,
  changed_columns text[] not null,
  old_values jsonb,
  new_values jsonb,
  changed_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at, field locking, audit
-- ---------------------------------------------------------------------------

create or replace function tracker_before_update()
returns trigger
language plpgsql
as $$
declare
  old_j jsonb := to_jsonb(old);
  new_j jsonb := to_jsonb(new);
  skip text[] := array['locked_fields', 'updated_at', 'created_at', 'id'];
  col text;
  changed text[] := '{}';
begin
  -- Pipeline (service role): never overwrite a locked column.
  if current_user = 'service_role' then
    foreach col in array coalesce(old.locked_fields, '{}') loop
      if old_j ? col and not (col = any (skip)) then
        new := jsonb_populate_record(new, jsonb_build_object(col, old_j -> col));
      end if;
    end loop;
  else
    -- Anyone else (SQL Editor, Studio): lock what they changed, and log it.
    for col in select key from jsonb_each(new_j) loop
      if not (col = any (skip)) and (new_j -> col) is distinct from (old_j -> col) then
        changed := changed || col;
      end if;
    end loop;
    if array_length(changed, 1) > 0 then
      new.locked_fields := (
        select coalesce(array_agg(distinct c), '{}')
        from unnest(coalesce(old.locked_fields, '{}') || changed) as c
      );
      insert into tracker_audit_log (table_name, row_id, changed_by, changed_columns, old_values, new_values)
      select tg_table_name, old.id, current_user, changed,
        (select jsonb_object_agg(c, old_j -> c) from unnest(changed) as c),
        (select jsonb_object_agg(c, new_j -> c) from unnest(changed) as c);
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists tracker_companies_before_update on tracker_companies;
create trigger tracker_companies_before_update before update on tracker_companies
  for each row execute function tracker_before_update();

drop trigger if exists tracker_events_before_update on tracker_events;
create trigger tracker_events_before_update before update on tracker_events
  for each row execute function tracker_before_update();

drop trigger if exists tracker_articles_before_update on tracker_articles;
create trigger tracker_articles_before_update before update on tracker_articles
  for each row execute function tracker_before_update();

-- ---------------------------------------------------------------------------
-- Lock the tables down
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'tracker_companies', 'tracker_company_aliases', 'tracker_events', 'tracker_event_parties',
    'tracker_sources', 'tracker_tracked_accounts', 'tracker_tags', 'tracker_articles',
    'tracker_article_tags', 'tracker_approvals', 'tracker_company_claims',
    'tracker_sanctions_entries', 'tracker_runs', 'tracker_jobs', 'tracker_audit_log'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Public views (run with the owner's rights, so they can read the private
-- tables; each one applies the hiding rules itself)
-- ---------------------------------------------------------------------------

-- Companies with a page: approved, not sanctioned, in scope, not Russian or Belarusian.
create or replace view tracker_public_companies as
select c.slug, c.name, c.hq_country, c.sector, c.founded_year, c.founders, c.website, c.description
from tracker_companies c
where c.status = 'approved'
  and not c.sanctioned
  and c.relevance in ('core', 'prime')
  and coalesce(c.hq_country, '') not in ('RU', 'BY');

-- One row per visible event, for the tracker table and company pages.
-- Sanctioned companies appear with name, country and the flag only.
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
  ), '') end) as search_text
from tracker_events e
join tracker_companies c on c.id = e.company_id
where e.visibility = 'visible'
  and not e.held
  and not e.has_blocked_region_party
  and coalesce(c.hq_country, '') not in ('RU', 'BY')
  and c.relevance in ('core', 'prime');

-- The values the tracker's filter dropdowns offer, so the page does not have
-- to read every row to build them.
create or replace view tracker_public_filter_options as
select 'country'::text as kind, country as value from tracker_public_events
  where country is not null group by country
union all
select 'sector', sector from tracker_public_events
  where sector is not null group by sector
union all
select 'type', type from tracker_public_events
  where type is not null group by type;

-- Sources shown on the tracker and on articles. Never leads, never for
-- sanctioned companies.
create or replace view tracker_public_sources as
select s.event_id, s.url, s.title_en, s.outlet, s.rank, s.published_at
from tracker_sources s
join tracker_events e on e.id = s.event_id
join tracker_companies c on c.id = e.company_id
where s.rank <= 5
  and s.status <> 'dropped'
  and e.visibility = 'visible'
  and not e.held
  and not e.has_blocked_region_party
  and not c.sanctioned
  and coalesce(c.hq_country, '') not in ('RU', 'BY');

-- Published tracker articles, with their tags.
create or replace view tracker_public_articles as
select
  a.slug, a.title, a.seo_title, a.seo_description, a.bullets, a.body, a.byline,
  a.published_at, a.update_until, a.is_updated, a.update_note,
  c.name as company_name,
  case when c.status = 'approved' then c.slug else null end as company_slug,
  e.id as event_id, e.type as event_type,
  coalesce((
    select jsonb_agg(jsonb_build_object('slug', t.slug, 'label', t.label) order by t.label)
    from tracker_article_tags at2 join tracker_tags t on t.id = at2.tag_id
    where at2.article_id = a.id
  ), '[]'::jsonb) as tags
from tracker_articles a
join tracker_events e on e.id = a.event_id
join tracker_companies c on c.id = e.company_id
where a.status = 'published'
  and e.visibility = 'visible'
  and not e.has_blocked_region_party
  and not c.sanctioned
  and coalesce(c.hq_country, '') not in ('RU', 'BY');

grant select on tracker_public_companies, tracker_public_events,
  tracker_public_sources, tracker_public_articles, tracker_public_filter_options
  to anon, authenticated;
