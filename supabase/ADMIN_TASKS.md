# Manual admin tasks

Recipes for things that don't have (and don't need) an in-app UI. Run these
directly in the Supabase SQL Editor. None of this is applied automatically -
same as the migrations in `supabase/migrations/`.

## Add a moderator

Find the person's id in Auth → Users, then:

```sql
insert into moderators (user_id) values ('<their auth.users id>');
```

## Remove a moderator

```sql
delete from moderators where user_id = '<their auth.users id>';
```

## Unban a user

Bans are otherwise only issued from the moderation queue UI (`/moderation`).

```sql
update profiles set banned_until = null where user_id = '<their auth.users id>';
```

## Manually adjust a News or Analysis post's view count

View counts come from `count(*)` over `news_post_views` rows for that
`(post_type, post_uid)` pair (one row per unique visitor) - see
`supabase/migrations/0015_analysis_post_engagement.sql` for why post_type
is part of the key. Always include `post_type` explicitly: it defaults to
`'news'`, so a query that omits it will silently add News views to what
you meant as an Analysis post's count (or vice versa).

To bump a single post's count, insert synthetic rows with random visitor
ids - the table doesn't care whether a row came from a real cookie or not:

```sql
-- Add 25 views to an Analysis post
insert into news_post_views (post_type, post_uid, visitor_id)
select 'analysis', 'the-post-slug', gen_random_uuid()::text
from generate_series(1, 25);
```

For setting (or topping up to) an exact target count across several posts
at once - News and Analysis mixed freely - fill in
`supabase/set_view_counts.sql` and run it; it's a reusable template, not a
one-time script.

To reduce a count instead, delete some rows (order doesn't matter, since
individual rows aren't meaningful - only the count is):

```sql
-- Remove 10 views from a post
delete from news_post_views
where id in (
  select id from news_post_views
  where post_type = 'analysis' and post_uid = 'the-post-slug'
  limit 10
);
```

To check the current total for one post:

```sql
select count(*) from news_post_views
where post_type = 'analysis' and post_uid = 'the-post-slug';
```

For seeding every existing post at once (e.g. giving the archive a
realistic-looking baseline before organic traffic arrives), see
`supabase/seed_view_counts.sql` (News) and `supabase/seed_analysis_view_counts.sql`
(Analysis) - one-time scripts, not meant to be run more than once (both are
self-guarding against that, but neither will include a post created after
it was generated). Both key on `post_type` (see
`supabase/migrations/0015_analysis_post_engagement.sql`), so re-running the
News one won't touch Analysis counts or vice versa.

## Schedule the Defence Tech Tracker's collect stage

The collect stage (`/api/tracker/collect`) polls the stalest few sources in
`lib/tracker/sources.mjs` each time it is called, so call it every few hours.
It uses no API tokens. This uses Supabase's scheduler, not GitHub Actions or
Vercel Cron.

1. In Vercel, add the environment variable `TRACKER_CRON_SECRET` (any long
   random string, e.g. `openssl rand -hex 32`) and redeploy.
2. In Supabase > Database > Extensions, enable `pg_cron` and `pg_net`.
3. In the SQL Editor, store the same secret and schedule the call (every
   three hours at quarter past):

```sql
select vault.create_secret('<TRACKER_CRON_SECRET>', 'tracker_cron_secret');

select cron.schedule('tracker-collect', '15 */3 * * *', $$
  select net.http_post(
    url := 'https://foxandlion.pub/api/tracker/collect',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')
    )
  );
$$);
```

Check it ran: `select * from cron.job_run_details order by start_time desc limit 5;`
and `select * from tracker_runs order by started_at desc limit 5;`.
A source that keeps failing shows in `tracker_source_state` (`consecutive_failures`).

Stop it: `select cron.unschedule('tracker-collect');`

Add a Bluesky or Mastodon account as a lead source (no code change):

```sql
insert into tracker_tracked_accounts (platform, handle) values ('bluesky', 'name.bsky.social');
```

## Schedule the Defence Tech Tracker's extraction stage

`/api/tracker/extract` has Claude Haiku read the items the collect stage
stored and record their facts (company, type, amount, parties). This is the
first stage that spends tokens: roughly a quarter of a cent per item, so
about 60 items a day is well under $1 a month. It stops by itself once
`TRACKER_MONTHLY_CAP_USD` (default 10) has been spent in the calendar month;
the run is then logged with status `capped`.

1. In Vercel add `ANTHROPIC_API_KEY` and, if you want a different ceiling,
   `TRACKER_MONTHLY_CAP_USD`; redeploy.
2. Run migration `0029_tracker_extract.sql`.
3. Schedule it half an hour after collect (reuses the stored secret):

```sql
select cron.schedule('tracker-extract', '45 */3 * * *', $$
  select net.http_post(
    url := 'https://foxandlion.pub/api/tracker/extract',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')
    )
  );
$$);
```

Check it: `select stage, status, items_extracted, dollars, error from tracker_runs order by started_at desc limit 6;`
This month's spend: `select sum(dollars) from tracker_runs where started_at >= date_trunc('month', now());`
What it found: `select title_en, extracted_facts->>'event_type', extracted_facts->'company'->>'name', extracted_facts->>'amount' from tracker_sources where status = 'extracted' order by extracted_at desc limit 20;`
Stop it: `select cron.unschedule('tracker-extract');`

## Schedule the Defence Tech Tracker's matching stage

`/api/tracker/match` connects each extracted item to a company and an event,
merges repeat reports, checks regions and sanctions, and decides what is held.
It uses no API tokens. Schedule it ten minutes after extract (snippet in
`supabase/TRACKER_LAUNCH_CHECKLIST.md`). Companies it creates are `pending`
and get no page until you approve them. To approve one:
`update tracker_companies set status = 'approved' where slug = '...';`
Items it was unsure about: `select url, review_note from tracker_sources where status = 'needs_review';`
