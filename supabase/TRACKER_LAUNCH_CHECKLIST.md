# Defence Tech Tracker: launch checklist

Everything below is done by you, in this order. Nothing in the tracker works
on the live site until step 1 is done, and the schedules in step 4 only work
after steps 1 to 3. Steps 1 to 4 do not make anything public: the tracker
starts in shadow mode (every new event is held back).

## 1. Deploy the code
- [ ] Review and merge the `tracker-foundation` branch (the pull request is
      yours to open and approve), so Vercel deploys it.

## 2. Vercel (the Fox and Lion project: Settings > Environment Variables)
- [ ] `TRACKER_CRON_SECRET`: a long random string (`openssl rand -hex 32`).
- [ ] `ANTHROPIC_API_KEY`: the same key the Digest uses is fine.
- [ ] `TRACKER_MONTHLY_CAP_USD`: optional, default 10.
- [ ] Leave `TRACKER_SHADOW_MODE` unset (shadow mode on).
- [ ] `TRACKER_WRITER_MODEL`: optional, default `claude-sonnet-5-5`.
- [ ] Email (the daily digest and the failure alerts): `TRACKER_SMTP_USER` and
      `TRACKER_SMTP_PASSWORD` (a Gmail address and its app password, the same
      pattern as the Digest; a throwaway account is fine as the sender) and
      `TRACKER_MAIL_TO` (where the emails go; defaults to the sender). Optional:
      `TRACKER_SMTP_HOST`, `TRACKER_SMTP_PORT`, `TRACKER_MAIL_FROM`.
- [ ] Redeploy (variables only apply to new deployments).

## 3. Supabase (SQL Editor, in the project the site uses): run in this order
- [ ] `supabase/migrations/0027_tracker_foundation.sql`
- [ ] `supabase/migrations/0028_tracker_collect.sql`
- [ ] `supabase/migrations/0029_tracker_extract.sql`
- [ ] `supabase/migrations/0030_tracker_match.sql`
- [ ] `supabase/migrations/0031_tracker_sanctions.sql`
- [ ] `supabase/migrations/0032_tracker_articles.sql`
- [ ] `supabase/migrations/0033_tracker_alerts.sql`

## 4. Turn on the schedule (Supabase)
- [ ] Database > Extensions: enable `pg_cron` and `pg_net`. (Not yet checked
      that your Free plan allows both; if one is missing, tell me.)
- [ ] Run the secret and schedule snippets in `supabase/ADMIN_TASKS.md`:
      collect at :15, extract at :45, and match and sanctions (below).

```sql
select cron.schedule('tracker-sanctions', '5 */6 * * *', $
  select net.http_post(
    url := 'https://foxandlion.pub/api/tracker/sanctions',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')
    )
  );
$);

select cron.schedule('tracker-match', '55 */3 * * *', $
  select net.http_post(
    url := 'https://foxandlion.pub/api/tracker/match',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')
    )
  );
$$);
```

## 5. Check it works (give it a few hours, or call each route once by hand)
- [ ] `select stage, status, items_seen, items_extracted, dollars, error from tracker_runs order by started_at desc limit 9;`
- [ ] Read the extracted facts (query in `ADMIN_TASKS.md`) and check about 20
      against their sources. Send me anything wrong.
- [ ] `select list_name, count(*) from tracker_sanctions_entries group by 1;` (about 5,000 UK,
      14,000 EU, 23,000 OFAC, 8,000 BIS today.)
- [ ] `select held_reason, count(*) from tracker_events group by 1;` (new events
      should all say "shadow mode").

## Reading the drafts (shadow mode)
Articles are written but not shown while their event is held:
```sql
select a.status, a.title, a.seo_description, a.bullets, a.body, e.held_reason
from tracker_articles a join tracker_events e on e.id = a.event_id order by a.written_at desc limit 20;
```
To clear an event so its article goes live on the next write run (only after you are happy with the shadow-mode drafts):
`update tracker_events set held = false, held_reason = null where id = '...';`
To take an article down: `update tracker_articles set status = 'held' where slug = '...';`

## The daily email
One email a day at 07:30 UTC, only when there is something to say: companies awaiting a
page, held events and held articles (each with Approve and Reject links), the shadow-mode
drafts, and a few lines of pipeline health. Each link opens a confirmation page and works
once, for seven days; an item is not sent again until its links have expired. Failure
alerts are separate: they are checked every three hours and repeat at most every 12 hours.
The alert check runs through the site, so it cannot report that the site itself is down.

## Ending shadow mode
Shadow mode ends only when you say so. When you are happy with the drafts:
1. In Vercel set `TRACKER_SHADOW_MODE=false` and redeploy.
2. Release the events that were held only for shadow mode (and sanctions lists, if loaded):
```sql
update tracker_events set held = false, held_reason = null
where held and held_reason ~ '^(shadow mode|sanctions lists not loaded)(; (shadow mode|sanctions lists not loaded))* (not needed for the steps above)
- [ ] Confirm the sanctions lists have loaded (the first four calls, six hours
      apart, load UK, EU, OFAC and BIS one by one):
      `select * from tracker_sanctions_lists;` shows four rows with status `ok`.
      Until then every event is held with "sanctions lists not loaded".
- [ ] Upgrade Supabase from Free (no backups, pauses when idle, 500 MB).
- [ ] Vercel plan: Hobby is non-commercial.
- [ ] Set `TRACKER_SHADOW_MODE=false` only after the review period.
- [ ] Decide the contract floor (proposed about £1m, set in the `tracker_article_queue` view).
;
```
Their drafts publish on the next write run.

## Before going public (not needed for the steps above)
- [ ] Confirm the sanctions lists have loaded (the first four calls, six hours
      apart, load UK, EU, OFAC and BIS one by one):
      `select * from tracker_sanctions_lists;` shows four rows with status `ok`.
      Until then every event is held with "sanctions lists not loaded".
- [ ] Upgrade Supabase from Free (no backups, pauses when idle, 500 MB).
- [ ] Vercel plan: Hobby is non-commercial.
- [ ] Set `TRACKER_SHADOW_MODE=false` only after the review period.
- [ ] Decide the contract floor (proposed about £1m, set in the `tracker_article_queue` view).
