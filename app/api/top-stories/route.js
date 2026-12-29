import { getNewsList } from '../../../lib/prismic';
import { getPublishedTrackerArticles } from '../../../lib/tracker';
import { getTopViewedPosts } from '../../../lib/postStats';
import { effectivePublishedAt } from '../../../lib/publishedDate';

// The "Top Stories" column beside a news article: the most-read news of the
// past week, topped up with the newest. One cached list for every article,
// refreshed hourly, so article pages do not need rebuilding to keep it current.
export const revalidate = 3600;

const WINDOW_DAYS = 7;
const COUNT = 7; // the column shows six, leaving out the article being read

export async function GET() {
  const [posts, tracker, viewed] = await Promise.all([
    getNewsList(),
    getPublishedTrackerArticles(),
    getTopViewedPosts('news', { days: WINDOW_DAYS, limit: COUNT * 3 }),
  ]);
  const stories = [
    ...posts.map((post) => ({ uid: post.uid, title: post.data.title, date: effectivePublishedAt(post) })),
    ...tracker.map((article) => ({ uid: article.slug, title: article.title, date: article.published_at })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  const byUid = new Map(stories.map((story) => [story.uid, story]));
  const top = viewed.map((row) => byUid.get(row.uid)).filter(Boolean);
  const list = [...new Set([...top, ...stories.slice(0, COUNT)])].slice(0, COUNT);
  return Response.json(list);
}
