import { getInitialTrackerEvents, getTrackerFilterOptions } from '../../../lib/tracker';
import TrackerTable from '../../../components/TrackerTable';

export const revalidate = 3600;

const DESCRIPTION =
  'A searchable record of defence tech funding rounds and deals, from 2000 onwards.';

export const metadata = {
  title: 'Defence Tech Tracker — Fox and Lion',
  description: DESCRIPTION,
};

export default async function TrackerPage() {
  const [{ rows, total }, options] = await Promise.all([getInitialTrackerEvents(), getTrackerFilterOptions()]);

  // Structured data for search engines (schema.org Dataset).
  const dataset = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Fox and Lion Defence Tech Tracker',
    description: DESCRIPTION,
    url: `${process.env.NEXT_PUBLIC_SITE_URL || 'https://foxandlion.pub'}/tracker`,
    creator: { '@type': 'Organization', name: 'Fox and Lion' },
    temporalCoverage: '2000/..',
    keywords: ['defence technology', 'funding rounds', 'defence contracts', 'venture capital'],
  };

  return (
    <div className="container page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dataset) }} />
      <div className="jobs-board__header">
        <h1>Defence Tech Tracker</h1>
        <p>
          Funding rounds and deals across defence technology, from 2000 onwards. Amounts are shown in their
          original currency.
        </p>
      </div>
      <TrackerTable initialRows={rows} initialTotal={total} options={options} />
    </div>
  );
}
