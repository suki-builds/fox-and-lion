-- Defence Tech Tracker, stage 3 (matching): lookup keys and bookkeeping.
--
-- name_key / alias_key hold a normalised form of a company name ("Helsing
-- GmbH" and "HELSING" both give "helsing"), so name variants resolve to one
-- company. The pipeline fills them in itself; a company or alias you add or
-- rename by hand has its key cleared by a trigger and refilled on the next run.
--
-- tracker_events.field_ranks remembers which source rank supplied each field,
-- so a better-ranked source can replace a value and a worse one cannot.
--
-- tracker_sources gains status 'needs_review' (an ambiguous company, or a
-- name that looks like a variant of an existing one) and a review_note.
--
-- Run after 0029_tracker_extract.sql, in the Supabase SQL Editor.

alter table tracker_companies add column if not exists name_key text;
create index if not exists tracker_companies_name_key_idx on tracker_companies (name_key text_pattern_ops);

alter table tracker_company_aliases add column if not exists alias_key text;
create index if not exists tracker_company_aliases_key_idx on tracker_company_aliases (alias_key);

alter table tracker_sanctions_entries add column if not exists name_key text;
create index if not exists tracker_sanctions_key_idx on tracker_sanctions_entries (name_key text_pattern_ops);

alter table tracker_events add column if not exists field_ranks jsonb not null default '{}'::jsonb;

alter table tracker_sources add column if not exists review_note text;
alter table tracker_sources drop constraint if exists tracker_sources_status_check;
alter table tracker_sources add constraint tracker_sources_status_check
  check (status in ('new', 'extracted', 'matched', 'dropped', 'pending_confirmation', 'expired', 'needs_review'));

create or replace function tracker_clear_name_key()
returns trigger
language plpgsql
as $$
begin
  if tg_table_name = 'tracker_companies' then
    new.name_key := null;
  else
    new.alias_key := null;
  end if;
  return new;
end;
$$;

-- Named so they fire after tracker_companies_before_update (alphabetical order),
-- which means clearing the key is never mistaken for a manual edit.
drop trigger if exists tracker_companies_name_key_reset on tracker_companies;
create trigger tracker_companies_name_key_reset before update of name on tracker_companies
  for each row execute function tracker_clear_name_key();

drop trigger if exists tracker_aliases_alias_key_reset on tracker_company_aliases;
create trigger tracker_aliases_alias_key_reset before update of alias on tracker_company_aliases
  for each row execute function tracker_clear_name_key();
