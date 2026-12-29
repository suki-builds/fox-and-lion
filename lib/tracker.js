import { createPublicClient } from './supabase/public';
import { compactRates } from './money.mjs';

// Reads for the Defence Tech Tracker pages. Everything goes through the
// tracker_public_* views (supabase/migrations/0027_tracker_foundation.sql),
// which already hide Russian and Belarusian rows and reduce sanctioned
// companies to a name, country and flag - nothing here re-checks that.
//
// Like lib/postStats.js, a failed read logs and returns an empty result, so
// a Supabase problem shows an empty tracker rather than a broken page.

export const TRACKER_PAGE_SIZE = 30;

export const EVENT_COLUMNS =
  'id, event_date, company_name, company_slug, country, sector, type, subtype, amount, currency, amount_is_ceiling, amount_normalised, parties, sanctioned, source_url, source_title, headline';

const TYPE_LABELS = { funding: 'Funding', deal: 'Deal' };

// The tag a deal carries. Partnerships and other deals carry none.
export const DEAL_TAGS = {
  contract: { label: 'Contract', subtypes: ['contract', 'framework_agreement', 'export_order'] },
  ma: { label: 'M&A', subtypes: ['acquisition', 'merger'] },
};

export function dealTag(subtype) {
  return Object.values(DEAL_TAGS).find((tag) => tag.subtypes.includes(subtype))?.label || null;
}

export function typeLabel(type) {
  return TYPE_LABELS[type] || '';
}

// 'series_a' -> 'Series A', 'mou' -> 'MoU', 'export_order' -> 'Export order'.
export function subtypeLabel(subtype) {
  if (!subtype) return '';
  if (subtype === 'mou') return 'MoU';
  const text = subtype.replace(/_/g, ' ');
  return (text.charAt(0).toUpperCase() + text.slice(1)).replace(/\bSeries ([a-z])\b/, (_, l) => `Series ${l.toUpperCase()}`);
}

// Exchange rates for showing amounts in pounds, euros or dollars
// (lib/money.mjs). European Central Bank rates via Frankfurter, fetched once a
// day. If they can't be read, amounts keep their reported currency.
export async function getDisplayRates() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const response = await fetch(`https://api.frankfurter.dev/v1/2000-01-01..${today}?base=USD&symbols=GBP,EUR`, {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? compactRates((await response.json()).rates) : [];
  } catch (error) {
    console.error('getDisplayRates failed:', error?.message || error);
    return [];
  }
}

const COUNTRY_NAMES =
  typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

// 'GB' -> 'United Kingdom'. Falls back to the code for anything unknown.
export function countryName(code) {
  if (!code) return '';
  try {
    return COUNTRY_NAMES?.of(code) || code;
  } catch {
    return code;
  }
}

export function formatEventDate(date) {
  if (!date) return '';
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// The first page of the tracker (newest first) plus the total row count,
// rendered into the page so the table is in the HTML for search engines.
export async function getInitialTrackerEvents() {
  const supabase = createPublicClient();
  const { data, count, error } = await supabase
    .from('tracker_public_events')
    .select(EVENT_COLUMNS, { count: 'exact' })
    .order('event_date', { ascending: false, nullsFirst: false })
    .range(0, TRACKER_PAGE_SIZE - 1);
  if (error) {
    console.error('getInitialTrackerEvents failed:', error.message || error);
    return { rows: [], total: 0 };
  }
  return { rows: data || [], total: count || 0 };
}

// { countries: ['DE', 'GB', ...], sectors: [...], types: ['deal', 'funding'] }
export async function getTrackerFilterOptions() {
  const supabase = createPublicClient();
  const { data, error } = await supabase.from('tracker_public_filter_options').select('kind, value');
  if (error) {
    console.error('getTrackerFilterOptions failed:', error.message || error);
    return { countries: [], sectors: [], types: [] };
  }
  const pick = (kind) =>
    (data || [])
      .filter((row) => row.kind === kind)
      .map((row) => row.value)
      .sort((a, b) => a.localeCompare(b));
  return { countries: pick('country'), sectors: pick('sector'), types: pick('type') };
}

// Approved companies for the headquarters map. Returns [] (no map) until
// migration 0038 has added these columns.
export async function getMapCompanies() {
  const { data, error } = await createPublicClient()
    .from('tracker_public_companies')
    .select('slug, name, logo_url, hq_city, hq_lat, hq_lng, product_category')
    .order('name')
    .limit(1000);
  if (error) {
    console.error('getMapCompanies failed:', error.message || error);
    return [];
  }
  return data || [];
}

export async function getCompanyBySlug(slug) {
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from('tracker_public_companies')
    .select('slug, name, hq_country, sector, founded_year, founders, website, description')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error('getCompanyBySlug failed:', error.message || error);
    return null;
  }
  return data;
}

// Everything a company page lists, newest first: its events, the sources
// behind them (the "headlines from other outlets"), and Fox and Lion's own
// tracker articles about it.
export async function getCompanyActivity(slug) {
  const supabase = createPublicClient();

  const { data: events, error } = await supabase
    .from('tracker_public_events')
    .select(EVENT_COLUMNS)
    .eq('company_slug', slug)
    .order('event_date', { ascending: false, nullsFirst: false });
  if (error) {
    console.error('getCompanyActivity events failed:', error.message || error);
    return { events: [], sources: [], articles: [] };
  }

  const eventIds = (events || []).map((e) => e.id);
  const [sourcesResult, articlesResult] = await Promise.all([
    eventIds.length
      ? supabase
          .from('tracker_public_sources')
          .select('event_id, url, title_en, outlet, rank, published_at')
          .in('event_id', eventIds)
          .order('published_at', { ascending: false, nullsFirst: false })
      : { data: [], error: null },
    supabase
      .from('tracker_public_articles')
      .select('slug, title, published_at, event_id, event_type, tags')
      .eq('company_slug', slug)
      .order('published_at', { ascending: false }),
  ]);
  if (sourcesResult.error) console.error('getCompanyActivity sources failed:', sourcesResult.error.message);
  if (articlesResult.error) console.error('getCompanyActivity articles failed:', articlesResult.error.message);

  return {
    events: events || [],
    sources: sourcesResult.data || [],
    articles: articlesResult.data || [],
  };
}

// ---- Tracker articles (the News section) ----
// Published by the pipeline into Supabase (tracker_public_articles already
// hides anything held, sanctioned, Russian or Belarusian). A failed read
// returns nothing, so News still renders from Prismic alone - which is also
// what happens before the tracker's migrations have been run.

// Published tracker articles, newest first, optionally only one tag's.
export async function getPublishedTrackerArticles(tagSlug = null) {
  const { data, error } = await createPublicClient()
    .from('tracker_public_articles')
    .select('slug, title, published_at, event_id, event_type, tags')
    .order('published_at', { ascending: false })
    .limit(500);
  if (error) {
    console.error('getPublishedTrackerArticles failed:', error.message || error);
    return [];
  }
  const rows = data || [];
  const listed = tagSlug ? rows.filter((a) => (a.tags || []).some((t) => t.slug === tagSlug)) : rows;
  return withDealTags(createPublicClient(), listed);
}

// Tracker articles show the deal's own tag (or none) where the site's shared
// tag says "Deals". They stay listed under Deals either way.
async function withDealTags(client, articles) {
  const ids = articles.filter((a) => a.event_type === 'deal').map((a) => a.event_id);
  if (ids.length === 0) return articles;
  const { data, error } = await client.from('tracker_public_events').select('id, subtype').in('id', ids);
  if (error) console.error('withDealTags failed:', error.message || error);
  const subtypes = new Map((data || []).map((e) => [e.id, e.subtype]));
  return articles.map((article) => {
    const label = dealTag(subtypes.get(article.event_id));
    const tags = (article.tags || []).flatMap((t) => (t.slug !== 'deals' ? [t] : label ? [{ ...t, label }] : []));
    return { ...article, tags };
  });
}

export async function getTrackerArticle(slug) {
  const { data, error } = await createPublicClient()
    .from('tracker_public_articles')
    .select('slug, title, seo_title, seo_description, body, byline, published_at, is_updated, update_note, company_name, company_slug, event_id, event_type, tags')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error('getTrackerArticle failed:', error.message || error);
    return null;
  }
  return data && (await withDealTags(createPublicClient(), [data]))[0];
}

// A News list entry for a tracker article, in the shape NewsListClient wants.
export function trackerArticleToItem(article, stats, { archived }) {
  return {
    id: `tracker-${article.slug}`,
    uid: article.slug,
    href: `/news/${article.slug}`,
    date: article.published_at,
    archived,
    title: article.title,
    sourceUrl: undefined,
    sourceName: '',
    coverImageUrl: undefined,
    category: (article.tags || [])[0]?.label,
    stats,
  };
}
