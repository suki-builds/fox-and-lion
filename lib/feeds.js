import { asText } from '@prismicio/client';
import { getLatestNews, getLatestAnalysis } from './prismic';
import { effectivePublishedAt } from './publishedDate';
import { absoluteUrl } from './siteUrl';
import { descriptionFromText } from './seo';

// Shared by the RSS feed (app/feed.xml) and the news sitemap
// (app/news-sitemap.xml).

// Control characters are not allowed in XML at all, so they are dropped.
export function escapeXml(text) {
  return String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// The newest News and Analysis pieces, newest first. Pieces an editor has set
// to noindex are left out, as they are from the main sitemap.
export async function latestArticles() {
  const [news, analysis] = await Promise.all([getLatestNews(100), getLatestAnalysis(20)]);
  const shape = (post, base, body) => ({
    title: post.data.title || '',
    url: absoluteUrl(`${base}/${post.uid}`),
    date: new Date(effectivePublishedAt(post)),
    description: post.data.meta_description || descriptionFromText(asText(body || [])),
  });
  return [
    ...news.filter((p) => !p.data.seo_no_index).map((p) => shape(p, '/news', p.data.commentary)),
    ...analysis.filter((p) => !p.data.seo_no_index).map((p) => shape(p, '/analysis', p.data.excerpt)),
  ]
    .filter((a) => a.title && !Number.isNaN(a.date.getTime()))
    .sort((a, b) => b.date - a.date);
}
