import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../lib/seo';
import { NEWS_TAGS, getTagBySlug } from '../../../../../lib/tags';
import { getNewsItems } from '../../../../../lib/newsItems';
import NewsListClient from '../../../../../components/NewsListClient';

export const revalidate = 3600;

// Only the tags listed in lib/tags.js have a page; anything else is a 404
// rather than an empty list.
export const dynamicParams = false;

export function generateStaticParams() {
  return NEWS_TAGS.map((tag) => ({ tag: tag.slug }));
}

export async function generateMetadata(props) {
  const params = await props.params;
  const tag = getTagBySlug(params.tag);
  if (!tag) return { title: 'News' };
  return pageMetadata({
    title: `${tag.label} News`,
    description: `Fox and Lion news tagged ${tag.label}.`,
    path: `/news/tag/${tag.slug}`,
  });
}

export default async function NewsTagPage(props) {
  const params = await props.params;
  const tag = getTagBySlug(params.tag);
  if (!tag) notFound();

  const posts = await getNewsItems(tag);

  return (
    <div className="container page">
      <h1>{tag.label}</h1>
      <NewsListClient posts={posts.slice(0, 20)} total={posts.length} moreUrl={`/api/news-items/${tag.slug}`} />
    </div>
  );
}
