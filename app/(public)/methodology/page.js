import Link from 'next/link';
import { pageMetadata } from '../../../lib/seo';
import { trackerIsPublic } from '../../../lib/trackerPublic';

export const metadata = pageMetadata({
  title: 'How the Defence Tech Tracker works',
  description: 'Where the Defence Tech Tracker gets its data, how its automated news articles are written and checked, and how to ask for a correction.',
  path: '/methodology',
});

export default function MethodologyPage() {
  return (
    <div className="container page">
      <h1>How the Defence Tech Tracker works</h1>
      <div className="article-body">
        <h2>What it is</h2>
        <p>
          The {trackerIsPublic() ? <Link href="/tracker">Defence Tech Tracker</Link> : 'Defence Tech Tracker'} records funding rounds and deals involving defence technology
          companies. Some of them also get a short news article from the Fox and Lion Funding Desk, which is written
          automatically from the recorded facts. Human-written Fox and Lion news and analysis is separate and is labelled
          with its own author.
        </p>

        <h2>Where the data comes from</h2>
        <p>
          The tracker reads a fixed list of public sources: company and investor press releases, government notices,
          defence and technology trade press, and news search feeds. It does not copy text from them, with one exception: a short quotation from an official statement, or a brief phrase from a press report, may appear in an article word for word and attributed to its speaker. Otherwise it records facts
          such as the company, the type of event, the amount, the date and the other parties, and links to the best
          available source. Where sources disagree on a figure, the most authoritative source for that kind of fact is
          used: government notices for contract details, and company or investor releases for funding rounds.
        </p>

        <h2>What is covered</h2>
        <p>
          Companies headquartered in Europe (including the UK, Norway, Switzerland and Ukraine), the U.S., China, South
          Korea, Japan, Taiwan and Canada. A company is included if it is built mainly for defence, security or military
          customers, or is an established defence prime or contractor. Everything else is left out. An article is written
          only when at least one party is headquartered in Europe. Smaller government contracts are recorded in the
          tracker but do not always get an article.
        </p>

        <h2>Currencies and totals</h2>
        <p>
          Amounts are shown in the currency of the original report. Where a total mixes currencies it is marked as
          approximate and uses exchange rates on the date of each event.
        </p>

        <h2>What is not shown</h2>
        <p>
          Companies headquartered in Russia or Belarus, and events with a Russian or Belarusian party, are not shown.
          Companies that appear on the UK, U.S. (OFAC and the Bureau of Industry and Security Entity List) or EU sanctions
          lists are shown with their name and country and a &ldquo;Sanctioned&rdquo; label only, with no article or
          company page. The lists are refreshed daily.
        </p>

        <h2>Checks before an article appears</h2>
        <p>
          Articles are held back for review, rather than published, when the extracted facts are uncertain, when sources
          disagree, when the amount is above about &euro;100 million, or when a company name is close to a sanctioned
          name. Company pages are only created after review.
        </p>

        <h2>Updates and corrections</h2>
        <p>
          An article can be updated for three days after it is published as further details arrive. After that its text is
          fixed, but a correction from a reliable source, or from us, can still update it, and the article then says that
          it was updated. If you see a mistake, please tell us through the <Link href="/contact">contact page</Link>,
          giving the article and what is wrong.
        </p>
      </div>
    </div>
  );
}
