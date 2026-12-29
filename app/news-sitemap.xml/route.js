import { escapeXml, latestArticles } from '../../lib/feeds';

// Google News sitemap. Google only reads pieces from the last two days here
// (the main sitemap covers the rest), so this is empty when nothing was
// published in that time.
export const revalidate = 600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;

export async function GET() {
  const urls = (await latestArticles())
    .filter((a) => Date.now() - a.date.getTime() < TWO_DAYS)
    .map(
      (a) => `<url>
<loc>${escapeXml(a.url)}</loc>
<news:news>
<news:publication><news:name>Fox and Lion</news:name><news:language>en</news:language></news:publication>
<news:publication_date>${a.date.toISOString()}</news:publication_date>
<news:title>${escapeXml(a.title)}</news:title>
</news:news>
</url>`
    );
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${urls.join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
