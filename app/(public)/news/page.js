import { pageMetadata } from '../../../lib/seo';
import { getNewsItems } from '../../../lib/newsItems';
import NewsListClient from '../../../components/NewsListClient';

export const revalidate = 3600;

export const metadata = pageMetadata({
  title: 'Defence Technology News',
  description: 'The latest UK and European defence technology news, written by Fox and Lion: procurement, funding, industry and capability.',
  path: '/news',
});

export default async function NewsListPage() {
  const posts = await getNewsItems();

  return (
    <div className="container page">
      <h1>News</h1>
      <NewsListClient posts={posts.slice(0, 20)} total={posts.length} moreUrl="/api/news-items/all" />
    </div>
  );
}
