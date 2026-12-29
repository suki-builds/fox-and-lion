import { getNewsList } from '../../../lib/prismic';
import { getPublishedTrackerArticles } from '../../../lib/tracker';
import { getTopViewedPosts } from '../../../lib/postStats';
import { effectivePublishedAt } from '../../../lib/publishedDate';
import { getBatchedThumbnails, newsTitleImage } from '../../../lib/newsThumbnails';
import { extractYouTubeId } from '../../../lib/youtube';

// The "Top Stories" column beside a news article: the most-read news of the
// past week, topped up with the newest. One cached list for every article,
// refreshed hourly, so article pages do not need rebuilding to keep it current.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

const WINDOW_DAYS = 7;
const COUNT = 7; // the column shows six, leaving out the article being read

export async function GET() {
  const [posts, tracker, viewed] = await Promise.all([
    getNewsList(),
    getPublishedTrackerArticles(),
    getTopViewedPosts('news', { days: WINDOW_DAYS, limit: COUNT * 3 }),
  ]);
  const stories = [
    ...posts.map((post) => ({ uid: post.uid, title: post.data.title, date: effectivePublishedAt(post), post })),
    ...tracker.map((article) => ({ uid: article.slug, title: article.title, date: article.published_at })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  const byUid = new Map(stories.map((story) => [story.uid, story]));
  const top = viewed.map((row) => byUid.get(row.uid)).filter(Boolean);
  const list = [...new Set([...top, ...stories.slice(0, COUNT)])].slice(0, COUNT);
  return Response.json(await withImages(list));
}

// The same main image the article itself shows: its own Title Image, then a
// video's thumbnail, then the source article's. Tracker articles have none.
async function withImages(list) {
  const sources = {};
  for (const { uid, post } of list) if (post?.data.source_url) sources[uid] = post.data.source_url;
  const thumbnails = await getBatchedThumbnails(sources);
  return list.map(({ post, ...story }) => {
    const video = post?.data.source_url ? extractYouTubeId(post.data.source_url) : null;
    const image = post
      ? newsTitleImage(post, { w: 640 }) || (video ? `https://i.ytimg.com/vi/${video}/hqdefault.jpg` : thumbnails[story.uid]?.image)
      : null;
    return { ...story, image: image || null };
  });
}
