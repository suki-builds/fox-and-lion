import { getLatestNews, getLatestAnalysis } from '../../lib/prismic';
import { effectivePublishedAt, sortByPublishedAt } from '../../lib/publishedDate';
import { absoluteUrl } from '../../lib/siteUrl';
import { trackerIsPublic } from '../../lib/trackerPublic';
import { asText } from '@prismicio/client';

// llms.txt: a plain-markdown map of the site for AI answer engines and
// agents (https://llmstxt.org). It says what Fox and Lion is, where the
// durable pages are, and lists the newest pieces so a model fetching one
// file can find current material without crawling.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

const oneLine = (text) => (text || '').replace(/\s+/g, ' ').trim();

function entry(post, base) {
  const date = (effectivePublishedAt(post) || '').slice(0, 10);
  return `- [${oneLine(post.data.title)}](${absoluteUrl(`${base}/${post.uid}`)})${date ? ` (${date})` : ''}`;
}

export async function GET() {
  // A failed Prismic read shouldn't turn the file into a 500; the static
  // sections are still worth serving.
  const [news, analysis] = await Promise.all([
    getLatestNews(20).catch(() => []),
    getLatestAnalysis(15).catch(() => []),
  ]);

  const newsLines = sortByPublishedAt(news)
    .filter((p) => !p.data.seo_no_index)
    .slice(0, 15)
    .map((p) => entry(p, '/news'));
  const analysisLines = sortByPublishedAt(analysis)
    .filter((p) => !p.data.seo_no_index)
    .slice(0, 10)
    .map((p) => {
      // Excerpts are often bullet lists with no end punctuation, so join the
      // lines explicitly instead of letting them run together.
      const excerpt = oneLine(p.data.meta_description) || oneLine(asText(p.data.excerpt, '; ').replace(/[;.]\s*(?=;)/g, ''));
      return `${entry(p, '/analysis')}${excerpt ? `: ${excerpt}` : ''}`;
    });

  const body = `# Fox and Lion

> Fox and Lion is a UK and European defence technology publication and community. It publishes original analysis, news written by its own editors, and a live jobs board for the defence technology sector. It was founded by two former military officers.

Coverage: defence procurement and capability gaps; defence technology startups; defence venture capital and funding; industrial base resilience and the policy landscape shaping defence technology.

Analysis is written by operators, founders, veterans, investors and policy insiders. Pages are in British English and carry a publish date.

## Main sections

- [Analysis](${absoluteUrl('/analysis')}): long-form commentary and interviews on defence technology, procurement and policy
- [News](${absoluteUrl('/news')}): defence technology news written by Fox and Lion
${trackerIsPublic() ? `- [Defence Tech Tracker](${absoluteUrl('/tracker')}): searchable record of defence tech funding rounds and deals, with a page for each company` : '- [Methodology](' + absoluteUrl('/methodology') + '): how Fox and Lion collects funding and deal data and writes its automated articles'}
- [Careers](${absoluteUrl('/careers')}): open roles at UK and European defence technology companies, updated daily
- [About](${absoluteUrl('/about')}): who we are and what we cover
- [Submission guidelines](${absoluteUrl('/submission-guidelines')}): how to write for us
- [Contact](${absoluteUrl('/contact')})

## Latest analysis

${analysisLines.join('\n') || '- See the Analysis section above.'}

## Latest news

${newsLines.join('\n') || '- See the News section above.'}

## Optional

- [Sitemap](${absoluteUrl('/sitemap.xml')})
- [Advertising guide](${absoluteUrl('/advertising-guide')})
- [Sponsorship guide](${absoluteUrl('/sponsorship-guide')})
- [Community guidelines](${absoluteUrl('/community-guidelines')})
`;

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
