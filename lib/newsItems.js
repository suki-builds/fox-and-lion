import { getNewsList, getNewsListByTag } from './prismic';
import { getBatchedThumbnails, newsTitleImage } from './newsThumbnails';
import { isHouseSource, resolveSourceName } from './format';
import { effectivePublishedAt, sortByPublishedAt, isOlderThanDays, ARCHIVE_AFTER_DAYS } from './publishedDate';
import { getBatchedPostStats } from './postStats';
import { primaryTag } from './tags';
import { getPublishedTrackerArticles, trackerArticleToItem } from './tracker';

// Every item for the News list, newest first; pass a tag from lib/tags.js for
// that tag's list only.
export async function getNewsItems(tag = null) {
  const [prismicPosts, trackerArticles] = await Promise.all([
    tag ? getNewsListByTag(tag.label) : getNewsList(),
    getPublishedTrackerArticles(tag?.slug),
  ]);
  const posts = sortByPublishedAt(prismicPosts);

  // Thumbnails and stats (votes/views/comments/shares) are both single
  // batched Supabase reads regardless of list length now - see
  // lib/newsThumbnails.js and lib/postStats.js. Thumbnails used to be a
  // live scrape of each post's source article, expensive enough that only
  // the first page was ever fetched eagerly; that's gone now that they're
  // pre-scraped and stored (via the Prismic publish webhook) rather than
  // fetched at render time.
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
      // '' rather than null for our own posts - PostCard resolves a null
      // sourceName from the URL itself, which would bring it back.
      sourceName: isHouseSource(post.data.source_url)
        ? ''
        : meta
          ? resolveSourceName(meta.siteName, post.data.source_url)
          : null,
      coverImageUrl: newsTitleImage(post, { w: 800 }) || meta?.image,
      category: tag ? tag.label : primaryTag(post.tags)?.label,
      stats: stats[post.uid],
    };
  });

  // Automated tracker articles are mixed in by date with the human-written posts.
  return [
    ...items,
    ...trackerArticles.map((a) => trackerArticleToItem(a, stats[a.slug], { archived: isOlderThanDays(a.published_at, ARCHIVE_AFTER_DAYS.news) })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));
}
