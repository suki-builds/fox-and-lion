import { createPublicClient } from './supabase/public';

// Reads for the Defence Tech Tracker pages. Everything goes through the
// tracker_public_* views (supabase/migrations/0027_tracker_foundation.sql),
// which already hide Russian and Belarusian rows and reduce sanctioned
// companies to a name, country and flag - nothing here re-checks that.
//
// Like lib/postStats.js, a failed read logs and returns an empty result, so
// a Supabase problem shows an empty tracker rather than a broken page.

export const TRACKER_PAGE_SIZE = 50;

export const EVENT_COLUMNS =
  'id, event_date, company_name, company_slug, country, sector, type, subtype, amount, currency, amount_is_ceiling, amount_normalised, parties, sanctioned, source_url, source_title';

const TYPE_LABELS = { funding: 'Funding', deal: 'Deal' };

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

// Amounts stay in their original currency. "up to" is added where the
// source gave a ceiling rather than a value paid. Returns '' when there is
// no amount (the row is shown without one rather than with a zero).
export function formatAmount(amount, currency, isCeiling = false) {
  if (amount === null || amount === undefined || amount === '') return '';
  const value = Number(amount);
  if (!Number.isFinite(value)) return '';
  let text;
  try {
    text = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: currency || 'USD',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
    if (!currency) text = text.replace(/^US\$|^\$/, '');
  } catch {
    text = `${currency || ''} ${value.toLocaleString('en-GB')}`.trim();
  }
  return isCeiling ? `up to ${text}` : text;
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
      .select('slug, title, published_at, tags')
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

// "Total raised": every funding round with an amount. One currency gives an
// exact sum in it. Mixed currencies are summed from the hidden normalised
// (USD) values and marked approximate, as the spec requires. Ceiling amounts
// ("up to") are never counted, and null means there is nothing to total.
export function totalRaised(events) {
  const rounds = events.filter(
    (e) => e.type === 'funding' && e.amount !== null && e.amount !== undefined && !e.amount_is_ceiling
  );
  if (rounds.length === 0) return null;
  const currencies = new Set(rounds.map((e) => e.currency));
  if (currencies.size === 1) {
    const sum = rounds.reduce((total, e) => total + Number(e.amount), 0);
    return { amount: sum, currency: [...currencies][0], approx: false, rounds: rounds.length };
  }
  if (rounds.some((e) => e.amount_normalised === null || e.amount_normalised === undefined)) return null;
  const sum = rounds.reduce((total, e) => total + Number(e.amount_normalised), 0);
  return { amount: sum, currency: 'USD', approx: true, rounds: rounds.length };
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
    .select('slug, title, published_at, tags')
    .order('published_at', { ascending: false })
    .limit(500);
  if (error) {
    console.error('getPublishedTrackerArticles failed:', error.message || error);
    return [];
  }
  const rows = data || [];
  return tagSlug ? rows.filter((a) => (a.tags || []).some((t) => t.slug === tagSlug)) : rows;
}

export async function getTrackerArticle(slug) {
  const { data, error } = await createPublicClient()
    .from('tracker_public_articles')
    .select('slug, title, seo_title, seo_description, bullets, body, byline, published_at, is_updated, update_note, company_name, company_slug, event_type, tags')
    .eq('slug', slug)
    .maybeSingle();
  if (error) {
    console.error('getTrackerArticle failed:', error.message || error);
    return null;
  }
  return data;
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
