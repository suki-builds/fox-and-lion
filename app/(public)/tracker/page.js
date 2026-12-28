import { getDisplayRates, getInitialTrackerEvents, getMapCompanies, getTrackerFilterOptions } from '../../../lib/tracker';
import { notFound } from 'next/navigation';
import { trackerIsPublic } from '../../../lib/trackerPublic';
import CompanyMap from '../../../components/CompanyMap';
import TrackerTable from '../../../components/TrackerTable';
import JsonLd from '../../../components/JsonLd';
import { pageMetadata } from '../../../lib/seo';
import { absoluteUrl } from '../../../lib/siteUrl';

export const revalidate = 3600;

const DESCRIPTION =
  'A searchable record of defence tech funding rounds and deals, from October 2026, with earlier years being added.';

export const metadata = pageMetadata({
  title: 'Defence Tech Tracker',
  description: DESCRIPTION,
  path: '/tracker',
});

export default async function TrackerPage() {
  if (!trackerIsPublic()) notFound(); // hidden until shadow mode ends (lib/trackerPublic.js)
  const [{ rows, total }, options, companies, rates] = await Promise.all([
    getInitialTrackerEvents(),
    getTrackerFilterOptions(),
    getMapCompanies(),
    getDisplayRates(),
  ]);

  // Structured data for search engines (schema.org Dataset).
  const dataset = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Fox and Lion Defence Tech Tracker',
    description: DESCRIPTION,
    url: absoluteUrl('/tracker'),
    creator: { '@type': 'Organization', name: 'Fox and Lion' },
    temporalCoverage: '2026-10-01/..',
    keywords: ['defence technology', 'funding rounds', 'defence contracts', 'venture capital'],
  };

  return (
    <div className="container page">
      <JsonLd data={dataset} />
      <div className="jobs-board__header">
        <h1>Defence Tech Tracker</h1>
      </div>
      <CompanyMap companies={companies} />
      <TrackerTable rates={rates} initialRows={rows} initialTotal={total} options={options} />
    </div>
  );
}
