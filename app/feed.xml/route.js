import { escapeXml, latestArticles } from '../../lib/feeds';
import { absoluteUrl } from '../../lib/siteUrl';

// The RSS feed: the newest 50 News and Analysis pieces.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

export async function GET() {
  const items = (await latestArticles()).slice(0, 50).map(
    (a) => `<item>
<title>${escapeXml(a.title)}</title>
<link>${escapeXml(a.url)}</link>
<guid>${escapeXml(a.url)}</guid>
<pubDate>${a.date.toUTCString()}</pubDate>
<description>${escapeXml(a.description)}</description>
</item>`
  );
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>Fox and Lion</title>
<link>${absoluteUrl('/')}</link>
<atom:link href="${absoluteUrl('/feed.xml')}" rel="self" type="application/rss+xml"/>
<description>UK and European defence technology news and analysis.</description>
<language>en-gb</language>
${items.join('\n')}
</channel>
</rss>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
