-- More protection: flood limits on view and share counting, and banned
-- accounts can no longer edit old comments. Needs 0039. Safe to run twice.

-- 1. Nothing oversized can be stored. "not valid" leaves old rows alone.
alter table news_post_views drop constraint if exists news_post_views_size;
alter table news_post_views add constraint news_post_views_size
  check (char_length(post_uid) <= 200 and char_length(visitor_id) <= 100) not valid;
alter table news_post_shares drop constraint if exists news_post_shares_size;
alter table news_post_shares add constraint news_post_shares_size
  check (char_length(post_uid) <= 200 and char_length(visitor_id) <= 100) not valid;

-- 2. One internet address can only add so many views or shares. Extra ones
--    are dropped silently, so a script can't push a story into Top Stories.
create index if not exists rate_limit_hits_age_idx on rate_limit_hits (created_at);

create or replace function limit_counting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  headers json := nullif(current_setting('request.headers', true), '')::json;
  ip text := coalesce(headers ->> 'cf-connecting-ip', split_part(headers ->> 'x-forwarded-for', ',', 1));
begin
  if coalesce(ip, '') <> ''
     and not check_rate_limit(tg_table_name || ':' || md5(ip), tg_argv[0]::int, 600) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists news_post_views_limit on news_post_views;
create trigger news_post_views_limit before insert on news_post_views
  for each row execute function limit_counting('200');
drop trigger if exists news_post_shares_limit on news_post_shares;
create trigger news_post_shares_limit before insert on news_post_shares
  for each row execute function limit_counting('20');

-- 3. A banned account can't rewrite its earlier comments.
create or replace function refuse_banned_edits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if is_banned() then
    raise exception 'You are currently banned from commenting.';
  end if;
  return new;
end;
$$;

drop trigger if exists news_post_comments_banned_edit on news_post_comments;
create trigger news_post_comments_banned_edit
  before update of body on news_post_comments
  for each row execute function refuse_banned_edits();
