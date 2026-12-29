-- Security hardening after the 26 December 2026 probe.
-- Run AFTER the matching site code is live: it removes the public key's
-- ability to write to the form tables, which the older code relied on.
-- Safe to run more than once.

-- 1. Script and HTML are refused in comments, whichever way they arrive.
--    Keep the patterns in step with lib/security/input.js.
create or replace function is_script_text(t text)
returns boolean
language sql
immutable
as $$
  select normalize(coalesce(t, ''), NFKC) ~* '</?[a-z!?]|javascript\s*:|vbscript\s*:|data\s*:\s*text/html|\mon(error|load|click|mouseover|focus|toggle|begin)\s*=|document\.(cookie|domain|location|write)|\m(alert|eval|prompt|confirm)\(|String\.fromCharCode';
$$;

create or replace function refuse_script_comments()
returns trigger
language plpgsql
as $$
begin
  if is_script_text(new.body) or is_script_text(new.guest_name)
     or coalesce(new.guest_name, '') ~* '[<>{}=;`\\]|script' then
    raise exception 'Code and HTML are not allowed in comments or names.';
  end if;
  -- The database sets the time, so a back-dated comment can't dodge the flood limit.
  if tg_op = 'INSERT' then
    new.created_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists news_post_comments_refuse_script on news_post_comments;
create trigger news_post_comments_refuse_script
  before insert or update of body, guest_name on news_post_comments
  for each row execute function refuse_script_comments();

-- 2. Script-style account names are refused too.
create or replace function is_username_blocked(candidate text)
returns boolean
language sql
immutable
as $$
  select regexp_replace(lower(candidate), '[^a-z0-9]', '', 'g')
    ~ '(admin|mod|foxandlion|sohyunpark|jinhyunglee|sukipark|script|onerror|onload|alert)';
$$;

-- 3. Rate limiting for the public forms. Only the server can call it.
create table if not exists rate_limit_hits (
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limit_hits_key_idx on rate_limit_hits (key, created_at);
alter table rate_limit_hits enable row level security;
revoke all on rate_limit_hits from anon, authenticated;

create or replace function check_rate_limit(p_key text, p_max int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_key));
  delete from rate_limit_hits where created_at < now() - interval '1 day';
  if (select count(*) from rate_limit_hits
      where key = p_key and created_at > now() - make_interval(secs => p_window_seconds)) >= p_max then
    return false;
  end if;
  insert into rate_limit_hits (key) values (p_key);
  return true;
end;
$$;
revoke all on function check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function check_rate_limit(text, int, int) to service_role;

-- 4. Forms and uploads can only be written through the site, which checks them.
drop policy if exists "anon insert only" on pitch_submissions;
drop policy if exists "anon insert only" on contact_messages;
drop policy if exists "anon insert only" on job_applications;
drop policy if exists "anon insert only" on newsletter_subscribers;
drop policy if exists "anon insert only - resumes" on storage.objects;
drop policy if exists "anon insert only - application-attachments" on storage.objects;
update storage.buckets set file_size_limit = 5242880 where id = 'resumes';
update storage.buckets set file_size_limit = 20971520 where id = 'application-attachments';

-- 5. The probe account stays banned from commenting.
update profiles set banned_until = 'infinity'
where user_id in (select id from auth.users where email = 'probe@foxandlion.pub');
