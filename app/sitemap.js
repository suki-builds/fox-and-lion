import { getNewsList, getAnalysisList } from '../lib/prismic';
import { getAllJobs } from '../lib/ats';
import { effectivePublishedAt } from '../lib/publishedDate';
import { absoluteUrl } from '../lib/siteUrl';
import { NEWS_TAGS } from '../lib/tags';
import { trackerIsPublic } from '../lib/trackerPublic';
import { createPublicClient } from '../lib/supabase/public';

// Regenerated hourly, matching the list pages. A publish in Prismic shows
// up here within that window.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

// Indexable static pages only. Left out on purpose: /sign-in, /account,
// /moderation (private), /tools/camo (unlisted, noindex), and the
// per-job /apply forms.
const STATIC_PAGES = [
  { path: '/', changeFrequency: 'daily', priority: 1 },
  { path: '/news', changeFrequency: 'daily', priority: 0.9 },
  { path: '/tracker', changeFrequency: 'daily', priority: 0.8, tracker: true },
  { path: '/methodology', changeFrequency: 'monthly', priority: 0.4 },
  { path: '/analysis', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/careers', changeFrequency: 'daily', priority: 0.8 },
  { path: '/about', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/contact', changeFrequency: 'yearly', priority: 0.4 },
  { path: '/submission-guidelines', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/advertising-guide', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/sponsorship-guide', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/community-guidelines', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/privacy-policy', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/terms-of-service', changeFrequency: 'yearly', priority: 0.2 },
];

// Prismic writes the time zone as +0000, which search engines reject; they
// need +00:00 or Z. Anything unreadable is left out rather than sent wrong.
function isoDate(value) {
  const date = new Date(value || NaN);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function postEntries(posts, base, priority) {
  return posts
    // An editor-set noindex has to keep a post out of the sitemap too -
    // listing a URL the page itself excludes sends a contradictory signal.
    .filter((post) => !post.data.seo_no_index)
    .map((post) => ({
      url: absoluteUrl(`${base}/${post.uid}`),
      lastModified: isoDate(post.last_publication_date || effectivePublishedAt(post)),
      changeFrequency: 'monthly',
      priority,
    }));
}

// Approved tracker company pages (tracker_public_companies already leaves out
// pending, sanctioned and Russian or Belarusian companies).
async function getCompanySlugs() {
  const { data, error } = await createPublicClient().from('tracker_public_companies').select('slug').limit(50000);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => row.slug);
}

export default async function sitemap() {
  const [news, analysis, jobs, companies] = await Promise.allSettled([
    getNewsList(),
    getAnalysisList(),
    getAllJobs(),
    getCompanySlugs(),
  ]);

  // One source failing shouldn't blank the whole sitemap (a sitemap that
  // suddenly shrinks reads as pages being removed); serve what loaded.
  const ok = (result, label) => {
    if (result.status === 'fulfilled') return result.value;
    console.error(`sitemap: ${label} unavailable: ${result.reason?.message || result.reason}`);
    return [];
  };

  const jobEntries = ok(jobs, 'jobs').map((job) => ({
    url: absoluteUrl(`/careers/${job.companySlug}/${job.platformId}`),
    lastModified: job.postedAt || undefined,
    changeFrequency: 'weekly',
    priority: 0.6,
  }));

  const companyEntries = ok(companies, 'tracker companies').map((slug) => ({
    url: absoluteUrl(`/companies/${slug}`),
    changeFrequency: 'weekly',
    priority: 0.6,
  }));
  const tagEntries = NEWS_TAGS.map((tag) => ({
    url: absoluteUrl(`/news/tag/${tag.slug}`),
    changeFrequency: 'daily',
    priority: 0.5,
  }));

  return [
    ...STATIC_PAGES.filter((page) => !page.tracker || trackerIsPublic()).map(({ path, tracker, ...rest }) => ({ url: absoluteUrl(path), ...rest })),
    ...postEntries(ok(news, 'news'), '/news', 0.8),
    ...postEntries(ok(analysis, 'analysis'), '/analysis', 0.8),
    ...jobEntries,
    ...(trackerIsPublic() ? companyEntries : []),
    ...tagEntries,
  ];
}
