import { NextResponse } from 'next/server';
import { getNewsItems } from '../../../../lib/newsItems';
import { NEWS_TAGS, getTagBySlug } from '../../../../lib/tags';

// The whole news list ('all') or one tag's, fetched by the News pages only when
// someone asks for more than the first 20. Cached like the pages themselves.
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ tag: 'all' }, ...NEWS_TAGS.map((tag) => ({ tag: tag.slug }))];
}

export async function GET(request, { params }) {
  const tag = params.tag === 'all' ? null : getTagBySlug(params.tag);
  return NextResponse.json(await getNewsItems(tag));
}
