import { NextResponse } from 'next/server';
import { getNewsItems } from '../../../../lib/newsItems';
import { NEWS_TAGS, getTagBySlug } from '../../../../lib/tags';

// The whole news list ('all') or one tag's, fetched by the News pages only when
// someone asks for more than the first 20. Cached like the pages themselves.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ tag: 'all' }, ...NEWS_TAGS.map((tag) => ({ tag: tag.slug }))];
}

export async function GET(request, props) {
  const params = await props.params;
  const tag = params.tag === 'all' ? null : getTagBySlug(params.tag);
  return NextResponse.json(await getNewsItems(tag));
}
