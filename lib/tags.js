// News tags. Human-written News posts are tagged with Prismic's built-in
// document tags (Prismic > document > Tags), so no custom type change is
// needed; the Defence Tech Tracker's articles carry the same labels from
// Supabase. A tag only counts if it is listed here - anything else a
// document happens to carry is ignored by the site.
//
// To add a tag: add a row here, then tag documents with exactly that label
// (Prismic tags are case-sensitive).
export const NEWS_TAGS = [
  { slug: 'funding-and-finance', label: 'Funding and Finance' },
  { slug: 'deals', label: 'Deals' },
];

const BY_SLUG = new Map(NEWS_TAGS.map((tag) => [tag.slug, tag]));
const BY_LABEL = new Map(NEWS_TAGS.map((tag) => [tag.label.toLowerCase(), tag]));

export function getTagBySlug(slug) {
  return BY_SLUG.get(slug) || null;
}

// The site tags a document carries, as { slug, label } in the order the
// document lists them. Unknown tags are dropped.
export function knownTags(rawTags) {
  return (rawTags || [])
    .map((raw) => BY_LABEL.get(String(raw).trim().toLowerCase()))
    .filter(Boolean);
}

// The one tag a list card shows. Cards show a single label, so when a
// document has several the first listed wins.
export function primaryTag(rawTags) {
  return knownTags(rawTags)[0] || null;
}

// The cached "Load more" lists behind the News pages, for cache refreshes.
export const NEWS_ITEM_PATHS = ['all', ...NEWS_TAGS.map((tag) => tag.slug)].map((slug) => `/api/news-items/${slug}`);
