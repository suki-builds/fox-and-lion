-- Logo, headquarters and product category for each company, used by the
-- tracker's world map. Run in the Supabase SQL editor after 0037, then fill the
-- columns with: node scripts/tracker-load-profiles.mjs
alter table tracker_companies add column if not exists logo_url text;
alter table tracker_companies add column if not exists hq_city text;
alter table tracker_companies add column if not exists hq_lat double precision;
alter table tracker_companies add column if not exists hq_lng double precision;
alter table tracker_companies add column if not exists product_category text;

-- New columns go at the end, as "create or replace view" requires.
create or replace view tracker_public_companies as
select c.slug, c.name, c.hq_country, c.sector, c.founded_year, c.founders, c.website, c.description,
  c.logo_url, c.hq_city, c.hq_lat, c.hq_lng, c.product_category
from tracker_companies c
where c.status = 'approved'
  and not c.sanctioned
  and c.relevance in ('core', 'prime')
  and coalesce(c.hq_country, '') not in ('RU', 'BY');
