-- Defence Tech Tracker: make the sanctions re-check fast enough to finish.
--
-- tracker_sanction_sweep() compared every company with every list entry, one
-- pair at a time, so with the full lists loaded (about 50,000 entries) Supabase
-- cancelled it for running too long ("canceling statement due to statement
-- timeout"). This version lists each company's names and aliases first and
-- then looks them up by key. Same rules, same results.
--
-- Run after 0035_tracker_backfill.sql, in the Supabase SQL Editor. Do NOT run
-- "select * from tracker_sanction_sweep()" there yourself: run from the editor
-- its changes count as manual edits and lock the fields. The pipeline calls it.

create index if not exists tracker_sanctions_key_eq_idx on tracker_sanctions_entries (name_key);

create or replace function tracker_sanction_sweep()
returns table (flagged int, unflagged int)
language plpgsql
as $$
declare
  n_flagged int;
  n_unflagged int;
begin
  create temp table _matches on commit drop as
  with keys as (
    select c.id as company_id, c.hq_country, c.name_key as key
    from tracker_companies c where c.name_key is not null
    union
    select c.id, c.hq_country, a.alias_key
    from tracker_company_aliases a
    join tracker_companies c on c.id = a.company_id
    where a.alias_key is not null and c.name_key is not null
  )
  select k.company_id, array_agg(distinct s.list_name order by s.list_name) as lists
  from keys k
  join tracker_sanctions_entries s
    on s.name_key = k.key
   and (s.countries = '{}' or k.hq_country is null or k.hq_country = any (s.countries))
  group by k.company_id;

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

analyze tracker_sanctions_entries;

revoke all on function tracker_sanction_sweep() from public, anon, authenticated;
grant execute on function tracker_sanction_sweep() to service_role;
