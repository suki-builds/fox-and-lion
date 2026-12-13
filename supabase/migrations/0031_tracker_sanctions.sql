-- Defence Tech Tracker: sanctions list loader.
--
-- tracker_sanctions_entries gains the countries each entity is listed with, so
-- a company that merely shares a name with a sanctioned entity elsewhere is
-- not flagged "Sanctioned" in public (it is held for review instead).
-- tracker_sanctions_lists records when each list was last refreshed.
-- tracker_sanction_sweep() re-checks every company against the current
-- lists, so a company sanctioned (or delisted) after its events were
-- recorded is flagged (or unflagged) without waiting for a new report.
--
-- Run after 0030_tracker_match.sql, in the Supabase SQL Editor.

alter table tracker_sanctions_entries add column if not exists countries text[] not null default '{}';
create index if not exists tracker_sanctions_list_idx on tracker_sanctions_entries (list_name, refreshed_at);

create table if not exists tracker_sanctions_lists (
  list_name text primary key,            -- 'uk', 'eu', 'ofac', 'bis'
  last_refreshed_at timestamptz,
  entry_count int not null default 0,
  last_status text check (last_status in ('ok', 'failed')),
  last_error text
);
alter table tracker_sanctions_lists enable row level security;
revoke all on tracker_sanctions_lists from anon, authenticated;

-- Runs with the caller's rights (the pipeline's service role), so a flag it
-- sets is not mistaken for a manual edit, and a flag you set by hand stays.
create or replace function tracker_sanction_sweep()
returns table (flagged int, unflagged int)
language plpgsql
as $$
declare
  n_flagged int;
  n_unflagged int;
begin
  create temp table _matches on commit drop as
  select c.id as company_id, array_agg(distinct s.list_name order by s.list_name) as lists
  from tracker_companies c
  join tracker_sanctions_entries s
    on (s.name_key = c.name_key
        or s.name_key in (select a.alias_key from tracker_company_aliases a where a.company_id = c.id))
   and (s.countries = '{}' or c.hq_country is null or c.hq_country = any (s.countries))
  where c.name_key is not null
  group by c.id;

  update tracker_companies c
  set sanctioned = true, sanctioned_lists = m.lists
  from _matches m
  where c.id = m.company_id and (not c.sanctioned or c.sanctioned_lists is distinct from m.lists);
  get diagnostics n_flagged = row_count;

  update tracker_companies c
  set sanctioned = false, sanctioned_lists = '{}'
  where c.sanctioned and not exists (select 1 from _matches m where m.company_id = c.id);
  get diagnostics n_unflagged = row_count;

  return query select n_flagged, n_unflagged;
end;
$$;

revoke all on function tracker_sanction_sweep() from public, anon, authenticated;
grant execute on function tracker_sanction_sweep() to service_role;
