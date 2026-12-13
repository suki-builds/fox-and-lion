import Link from 'next/link';
import { notFound } from 'next/navigation';
import { trackerIsPublic } from '../../../../lib/trackerPublic';
import JsonLd from '../../../../components/JsonLd';
import { breadcrumbJsonLd } from '../../../../lib/jsonLd';
import { pageMetadata } from '../../../../lib/seo';
import { absoluteUrl } from '../../../../lib/siteUrl';
import {
  countryName,
  formatAmount,
  formatEventDate,
  getCompanyActivity,
  getCompanyBySlug,
  subtypeLabel,
  totalRaised,
  typeLabel,
} from '../../../../lib/tracker';

export const revalidate = 3600;

// Company pages are generated on first request and cached, not built ahead
// with the rest of the site - there may be thousands, and they must not add
// to deploy time or build-time database load.
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }) {
  const company = await getCompanyBySlug(params.slug);
  if (!company) return { title: 'Company' };
  return pageMetadata({
    title: `${company.name} funding and deals`,
    description: `Funding rounds, deals and news for ${company.name}, from the Fox and Lion Defence Tech Tracker.`,
    path: `/companies/${company.slug}`,
  });
}

function EventList({ events, empty }) {
  if (events.length === 0) return <p className="company-page__empty">{empty}</p>;
  return (
    <ul className="company-page__list">
      {events.map((event) => (
        <li key={event.id}>
          <span className="company-page__date">{formatEventDate(event.event_date)}</span>
          <span className="company-page__what">
            {subtypeLabel(event.subtype) || typeLabel(event.type)}
            {formatAmount(event.amount, event.currency, event.amount_is_ceiling)
              ? ` · ${formatAmount(event.amount, event.currency, event.amount_is_ceiling)}`
              : ''}
          </span>
          {(event.parties || []).length > 0 && (
            <span className="company-page__parties">{event.parties.map((p) => p.name).join(', ')}</span>
          )}
          {event.source_url && (
            <a href={event.source_url} target="_blank" rel="noopener noreferrer" className="company-page__source">
              {event.source_title || 'Source'}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function CompanyPage({ params }) {
  if (!trackerIsPublic()) notFound(); // hidden until shadow mode ends (lib/trackerPublic.js)
  const company = await getCompanyBySlug(params.slug);
  if (!company) notFound();

  const { events, sources, articles } = await getCompanyActivity(params.slug);
  const funding = events.filter((e) => e.type === 'funding');
  const deals = events.filter((e) => e.type === 'deal');
  const total = totalRaised(events);

  const organization = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: company.name,
    url: company.website || undefined,
    description: company.description || undefined,
    foundingDate: company.founded_year ? String(company.founded_year) : undefined,
    address: company.hq_country ? { '@type': 'PostalAddress', addressCountry: company.hq_country } : undefined,
    mainEntityOfPage: absoluteUrl(`/companies/${company.slug}`),
  };

  return (
    <div className="container page company-page">
      <JsonLd
        data={[
          organization,
          breadcrumbJsonLd([
            { name: 'Home', path: '/' },
            { name: 'Tracker', path: '/tracker' },
            { name: company.name, path: `/companies/${company.slug}` },
          ]),
        ]}
      />
      <h1>{company.name}</h1>
      {company.description && <p className="company-page__description">{company.description}</p>}

      <dl className="company-page__facts">
        {company.hq_country && (
          <div>
            <dt>Headquarters</dt>
            <dd>{countryName(company.hq_country)}</dd>
          </div>
        )}
        {company.founded_year && (
          <div>
            <dt>Founded</dt>
            <dd>{company.founded_year}</dd>
          </div>
        )}
        {company.founders?.length > 0 && (
          <div>
            <dt>Founders</dt>
            <dd>{company.founders.join(', ')}</dd>
          </div>
        )}
        {company.website && (
          <div>
            <dt>Website</dt>
            <dd>
              <a href={company.website} target="_blank" rel="noopener noreferrer nofollow">
                {company.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
              </a>
            </dd>
          </div>
        )}
        {total && (
          <div>
            <dt>Total raised</dt>
            <dd>
              {total.approx ? 'approx. ' : ''}
              {formatAmount(total.amount, total.currency)}
            </dd>
          </div>
        )}
      </dl>

      <div className="section-header">
        <h2 className="section-label">Funding</h2>
      </div>
      <EventList events={funding} empty="No funding rounds recorded yet." />

      <div className="section-header">
        <h2 className="section-label">Deals</h2>
      </div>
      <EventList events={deals} empty="No deals recorded yet." />

      <div className="section-header">
        <h2 className="section-label">News</h2>
      </div>
      {articles.length === 0 && sources.length === 0 ? (
        <p className="company-page__empty">No news recorded yet.</p>
      ) : (
        <ul className="company-page__list">
          {articles.map((article) => (
            <li key={article.slug}>
              <span className="company-page__date">{formatEventDate(article.published_at)}</span>
              <Link prefetch={false} href={`/news/${article.slug}`} className="company-page__what">
                {article.title}
              </Link>
              <span className="company-page__parties">Fox and Lion</span>
            </li>
          ))}
          {sources.map((source) => (
            <li key={source.url}>
              <span className="company-page__date">{formatEventDate(source.published_at)}</span>
              <a href={source.url} target="_blank" rel="noopener noreferrer" className="company-page__what">
                {source.title_en || source.url}
              </a>
              {source.outlet && <span className="company-page__parties">{source.outlet}</span>}
            </li>
          ))}
        </ul>
      )}

      <p className="company-page__note">
        Facts on this page come from the sources linked above. See our{' '}
        <Link prefetch={false} href="/tracker">tracker</Link> for every recorded round and deal.
      </p>
    </div>
  );
}
