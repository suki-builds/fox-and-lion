import { notFound } from 'next/navigation';
import { getNewsListByTag } from '../../../../../lib/prismic';
import { pageMetadata } from '../../../../../lib/seo';
import { NEWS_TAGS, getTagBySlug } from '../../../../../lib/tags';
import { getBatchedThumbnails, newsTitleImage } from '../../../../../lib/newsThumbnails';
import { isHouseSource, resolveSourceName } from '../../../../../lib/format';
import { effectivePublishedAt, sortByPublishedAt, isOlderThanDays, ARCHIVE_AFTER_DAYS } from '../../../../../lib/publishedDate';
import { getBatchedPostStats } from '../../../../../lib/postStats';
import { getPublishedTrackerArticles, trackerArticleToItem } from '../../../../../lib/tracker';
import NewsListClient from '../../../../../components/NewsListClient';

export const revalidate = 3600;

// Only the tags listed in lib/tags.js have a page; anything else is a 404
// rather than an empty list.
export const dynamicParams = false;

export function generateStaticParams() {
  return NEWS_TAGS.map((tag) => ({ tag: tag.slug }));
}

export function generateMetadata({ params }) {
  const tag = getTagBySlug(params.tag);
  if (!tag) return { title: 'News' };
  return pageMetadata({
    title: `${tag.label} News`,
    description: `Fox and Lion news tagged ${tag.label}.`,
    path: `/news/tag/${tag.slug}`,
  });
}

export default async function NewsTagPage({ params }) {
  const tag = getTagBySlug(params.tag);
  if (!tag) notFound();

  const [prismicPosts, trackerArticles] = await Promise.all([getNewsListByTag(tag.label), getPublishedTrackerArticles(tag.slug)]);
  const posts = sortByPublishedAt(prismicPosts);

  const uidToSourceUrl = {};
  posts.forEach((post) => {
    if (post.data.source_url) uidToSourceUrl[post.uid] = post.data.source_url;
  });

  const [thumbnails, stats] = await Promise.all([
    getBatchedThumbnails(uidToSourceUrl),
    getBatchedPostStats('news', [...posts.map((post) => post.uid), ...trackerArticles.map((a) => a.slug)]),
  ]);

  const items = posts.map((post) => {
    const date = effectivePublishedAt(post);
    const meta = thumbnails[post.uid];
    return {
      id: post.id,
      uid: post.uid,
      href: `/news/${post.uid}`,
      date,
      archived: isOlderThanDays(date, ARCHIVE_AFTER_DAYS.news),
      title: post.data.title,
      sourceUrl: post.data.source_url,
      sourceName: isHouseSource(post.data.source_url)
        ? ''
        : meta
          ? resolveSourceName(meta.siteName, post.data.source_url)
          : null,
      coverImageUrl: newsTitleImage(post, { w: 800 }) || meta?.image,
      category: tag.label,
      stats: stats[post.uid],
    };
  });

  return (
    <div className="container page">
      <h1>{tag.label}</h1>
      <NewsListClient
        posts={[
          ...items,
          ...trackerArticles.map((a) => trackerArticleToItem(a, stats[a.slug], { archived: isOlderThanDays(a.published_at, ARCHIVE_AFTER_DAYS.news) })),
        ].sort((a, b) => new Date(b.date) - new Date(a.date))}
      />
    </div>
  );
}
