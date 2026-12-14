# Defence Tech Tracker: what you need to do

Everything below is yours to do, in this order. Steps 1 to 6 do not make
anything public: the tracker starts in shadow mode, where it collects, reads,
matches and drafts, but holds every event back. Nothing is on the live site
until step 9.

Where things are: **Vercel** is the Fox and Lion project (Settings >
Environment Variables). **Supabase** is the project the site already uses (the
SQL Editor is in its left sidebar).

## 1. Deploy the code
- [ ] Review and merge the `tracker-foundation` branch, so Vercel deploys it.
      The new routes do not exist on the live site until this is done. Merging is safe before
      the tracker is ready: the Tracker tab, the /tracker page, company pages and their
      sitemap entries stay hidden until `TRACKER_SHADOW_MODE=false` (step 9). The only
      public change is a /methodology page, plus tracker articles in News once released.
      To preview the hidden pages first, set `TRACKER_SHADOW_MODE=false` for the Vercel
      **Preview** environment only.

## 2. Make the sending mailbox and the intake mailbox
One throwaway Gmail account can do both jobs (an existing one is fine; keep
anything personal out of it).
- [ ] Turn on 2-Step Verification for it, then create an **app password** at
      myaccount.google.com/apppasswords (name it "Fox and Lion tracker"; Google
      shows the 16 characters once, so copy them straight into Vercel).
- [ ] Subscribe to the newsletter you want read (the LinkedIn one) **with your
      own LinkedIn account**, then in your own Gmail add a filter: from that
      newsletter's sender, forward to the throwaway address. Gmail sends a
      confirmation to the throwaway; confirm it once.
- [ ] To send me a tip, email or forward it to the throwaway **from your own
      address**. Paste the text of an X post into the email; X and LinkedIn
      links themselves cannot be read.

## 3. Vercel environment variables (then redeploy: they only apply to new deployments)
| Variable | What to put |
| --- | --- |
| `TRACKER_CRON_SECRET` | a long random string (`openssl rand -hex 32`) |
| `ANTHROPIC_API_KEY` | the key the Digest uses is fine |
| `TRACKER_MONTHLY_CAP_USD` | optional, default 10 (stops all Claude spending for the month) |
| `TRACKER_WRITER_MODEL` | optional, default `claude-sonnet-5-5` |
| `TRACKER_SMTP_USER`, `TRACKER_SMTP_PASSWORD` | the throwaway address and its app password (sending) |
| `TRACKER_MAIL_TO` | where the daily email and alerts go (default: the sender) |
| `TRACKER_INBOX_ADDRESS`, `TRACKER_INBOX_APP_PASSWORD` | the same throwaway and password (reading) |
| `TRACKER_INBOX_TIP_SENDERS` | your own address(es), comma separated: only these may send tips |
| `TRACKER_INBOX_NEWSLETTER_SENDERS` | optional, default `linkedin.com`; change it if the newsletter comes from elsewhere (see step 7) |
| `TRACKER_SHADOW_MODE` | **leave unset**: shadow mode stays on |

## 4. Supabase SQL Editor: run these files, in this order
- [ ] `supabase/migrations/0027_tracker_foundation.sql`
- [ ] `0028_tracker_collect.sql`
- [ ] `0029_tracker_extract.sql`
- [ ] `0030_tracker_match.sql`
- [ ] `0031_tracker_sanctions.sql`
- [ ] `0032_tracker_articles.sql`
- [ ] `0033_tracker_alerts.sql`
- [ ] `0034_tracker_gov_cursor.sql`

## 5. Turn on the schedule (Supabase)
- [ ] Database > Extensions: enable `pg_cron`, `pg_net` and (if it is listed)
      `supabase_vault`. I have not been able to check that your Free plan allows
      them; if one is missing, tell me.
- [ ] Paste this once (replace the secret with the one from step 3):

```sql
select vault.create_secret('PASTE_TRACKER_CRON_SECRET_HERE', 'tracker_cron_secret');

do $$
declare j record;
begin
  for j in select * from (values
    ('tracker-collect',    '15 */3 * * *', 'collect'),     -- read the sources
    ('tracker-inbox',      '35 */3 * * *', 'inbox'),       -- read the mailbox
    ('tracker-extract',    '45 */3 * * *', 'extract'),     -- Claude Haiku reads what was found
    ('tracker-match',      '55 */3 * * *', 'match'),       -- companies, events, sanctions, regions
    ('tracker-write',      '10 */3 * * *', 'write'),       -- Claude writes and publishes articles
    ('tracker-sanctions',  '5 */6 * * *',  'sanctions'),   -- refresh one sanctions list
    ('tracker-alerts',     '25 */3 * * *', 'alerts'),      -- failure alerts
    ('tracker-digest',     '30 7 * * *',   'digest')       -- the daily email
  ) as t(name, schedule, route) loop
    perform cron.schedule(j.name, j.schedule, format($f$select net.http_post(url := 'https://foxandlion.pub/api/tracker/%s', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')))$f$, j.route));
  end loop;
end $$;
```

- [ ] Stop one: `select cron.unschedule('tracker-write');`

## 6. Check it works (give it a day, or open each route by hand)
- [ ] Runs: `select stage, status, items_seen, items_extracted, dollars, error from tracker_runs order by started_at desc limit 20;`
- [ ] Sanctions lists (all four load within about a day): `select * from tracker_sanctions_lists;`
- [ ] Read what Claude extracted and **check about 20 against their sources; send me anything wrong**:
      `select title_en, extracted_facts->>'event_type', extracted_facts->'company'->>'name', extracted_facts->>'amount' from tracker_sources where status in ('extracted','matched') order by extracted_at desc limit 20;`
- [ ] New events should all be held: `select held_reason, count(*) from tracker_events group by 1;`
- [ ] Spend this month: `select sum(dollars) from tracker_runs where started_at >= date_trunc('month', now());`

## 7. Check the mailbox intake
- [ ] After the first newsletter has been forwarded and the next scheduled inbox run has happened, look at the
      last responses (the route needs the secret, so a browser cannot open it):
      `select content from net._http_response order by created desc limit 5;`
      and find the `/api/tracker/inbox` one. If `ignored` is above 0 and `ignoredSenders` shows a
      domain that is the newsletter's, set `TRACKER_INBOX_NEWSLETTER_SENDERS` to it and redeploy.
- [ ] The newsletter's mail has to carry a valid signature from its sender (almost all do, and Gmail
      forwarding keeps it). If real newsletters keep being ignored, tell me.

The government feeds (UK Contracts Finder and EU TED, both keyless and official) need nothing from you. TED returns
about 50 defence-buyer award notices a day and each costs Claude Haiku roughly 0.04 of a cent to judge, so well under
$1 a month. Most are routine (catering, fuel) and are dropped as out of scope.

## 8. Shadow mode: two weeks of review
- [ ] Read the daily email (07:30 UTC). It lists companies awaiting a page, held events and held
      articles (each with Approve and Reject links), the drafted articles and pipeline health.
- [ ] Read the drafts directly if you want more:
      `select a.status, a.title, a.seo_description, a.bullets, a.body, e.held_reason from tracker_articles a join tracker_events e on e.id = a.event_id order by a.written_at desc limit 20;`
- [ ] Approve or reject the companies by email. A company page appears only after approval.
- [ ] Tell me what is wrong with the drafts (wording, facts, anything the style checker missed).
- [ ] Optional: add Bluesky or Mastodon accounts as lead sources:
      `insert into tracker_tracked_accounts (platform, handle) values ('bluesky', 'name.bsky.social');`

## Backfill: 1 October 2026 to now (a one-off, a few hours)
Reads the history the sources still offer (the UK and EU government APIs, Google News searches with date ranges,
and the trade feeds that page back), then runs it through the normal extraction and matching. Backfilled events
appear in the tracker and on company pages but never get an article, and their companies are left out of the daily
email (you review them in bulk, below). Expect about 8,000 items collected, about 5,000 read by Claude, and about
$2 of spending (the monthly cap of $10 still applies).
- [ ] Merge the pull request that adds it, then run `supabase/migrations/0035_tracker_backfill.sql` in the SQL Editor.
- [ ] In Vercel add `TRACKER_EXTRACT_MAX_ITEMS=80` and `TRACKER_MATCH_MAX_ITEMS=40` (temporary: they let each run
      read and match more), then redeploy.
- [ ] In the SQL Editor start it (backfill every 2 minutes; extraction and matching every 10 minutes while it runs):
```sql
select cron.schedule('tracker-backfill', '*/2 * * * *', $select net.http_post(url := 'https://foxandlion.pub/api/tracker/backfill', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')), timeout_milliseconds := 60000)$);
select cron.schedule('tracker-extract', '*/10 * * * *', $select net.http_post(url := 'https://foxandlion.pub/api/tracker/extract', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')), timeout_milliseconds := 60000)$);
select cron.schedule('tracker-match', '5,15,25,35,45,55 * * * *', $select net.http_post(url := 'https://foxandlion.pub/api/tracker/match', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')), timeout_milliseconds := 60000)$);
```
- [ ] Watch it. The collecting part finishes within about 30 minutes; the reading part takes several hours:
      `select cursor, count(*) from tracker_source_state where source_key like 'backfill:%' group by 1;` (all `done`)
      and `select status, count(*) from tracker_sources group by 1;` (the `new` count falling towards 0).
- [ ] When every backfill job says `done`: `select cron.unschedule('tracker-backfill');`
- [ ] When `new` is near 0, put extraction and matching back to every three hours and remove the two temporary
      variables from Vercel (then redeploy):
```sql
select cron.schedule('tracker-extract', '45 */3 * * *', $select net.http_post(url := 'https://foxandlion.pub/api/tracker/extract', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')), timeout_milliseconds := 60000)$);
select cron.schedule('tracker-match', '55 */3 * * *', $select net.http_post(url := 'https://foxandlion.pub/api/tracker/match', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tracker_cron_secret')), timeout_milliseconds := 60000)$);
```
- [ ] Spend check: `select sum(dollars) from tracker_runs where started_at >= date_trunc('month', now());`

### Bulk company review (instead of one email each)
- [ ] List the companies waiting, most active first (use the Results panel's download button for a spreadsheet):
```sql
select c.slug, c.name, c.hq_country, c.relevance, count(e.id) as events, max(e.event_date) as latest
from tracker_companies c join tracker_events e on e.company_id = c.id
where c.status = 'pending' and c.relevance in ('core', 'prime')
group by c.id order by events desc, latest desc;
```
- [ ] Approve the ones you want (a company page appears only for approved companies) and reject the rest:
`update tracker_companies set status = 'approved' where slug in ('slug-one', 'slug-two');`
`update tracker_companies set status = 'rejected' where slug in ('slug-three');`

## 9. Going live
Do these only when you are happy with the drafts.
- [ ] Decide the contract floor (proposed about £1m; it is a number in the `tracker_article_queue` view).
- [ ] Load the sanctions lists first (step 6) so events are no longer held for "sanctions lists not loaded".
- [ ] Upgrade Supabase from Free first (no backups, pauses when idle, 500 MB limit) and check the Vercel
      plan (Hobby is non-commercial).
- [ ] In Vercel set `TRACKER_SHADOW_MODE=false` and redeploy.
- [ ] Release the events held only for shadow mode (their drafts publish on the next write run):
```sql
update tracker_events set held = false, held_reason = null
where held and held_reason ~ '^(shadow mode|sanctions lists not loaded)(; (shadow mode|sanctions lists not loaded))*$';
```
- [ ] To take an article down: `update tracker_articles set status = 'held' where slug = '...';`

## Not built yet (mine to do, not yours)
- The backfill before October 2026 (the October to now backfill is above).
- Company claims.
- U.S. government contracts. The DoD daily announcements page blocks automated requests (so it is not read), and SAM.gov
  needs a free API key: if you register one at sam.gov and want it covered, tell me. USAspending is public but lagged and
  cumulative per award, so I did not use it.
- Tracker articles on the home page's news list.
- A reviewed check of Claude's extraction and article quality on real items, which needs step 6.

## Things I could not verify from here
- Real Supabase behaviour of the new queries, and whether `pg_cron`, `pg_net` and the vault are available on your plan.
- The live Claude calls, real email sending over Gmail, and reading the mailbox over IMAP.
- The sender address LinkedIn uses for the newsletter (hence step 7).
