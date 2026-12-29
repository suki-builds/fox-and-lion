import { webUrl } from '../../../../lib/security/url';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { trackerIsPublic } from '../../../../lib/trackerPublic';
import JsonLd from '../../../../components/JsonLd';
import { breadcrumbJsonLd } from '../../../../lib/jsonLd';
import { pageMetadata } from '../../../../lib/seo';
import { absoluteUrl } from '../../../../lib/siteUrl';
import {
  countryName,
  formatEventDate,
  getCompanyActivity,
  getCompanyBySlug,
  getDisplayRates,
  subtypeLabel,
  typeLabel,
} from '../../../../lib/tracker';
import { formatEventAmount, formatMoney, totalRaised } from '../../../../lib/money.mjs';

export const revalidate = 3600;

// Company pages are generated on first request and cached, not built ahead
// with the rest of the site - there may be thousands, and they must not add
// to deploy time or build-time database load.
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

export async function generateMetadata(props) {
  const params = await props.params;
  const company = await getCompanyBySlug(params.slug);
  if (!company) return { title: 'Company' };
  return pageMetadata({
    title: `${company.name} funding and deals`,
    description: `Funding rounds, deals and news for ${company.name}, from the Fox and Lion Defence Tech Tracker.`,
    path: `/companies/${company.slug}`,
  });
}

function EventItem({ event, rates }) {
  const amount = formatEventAmount(event, rates);
  return (
    <li>
      <span className="company-page__date">{formatEventDate(event.event_date)}</span>
      <span className="company-page__what">
        {subtypeLabel(event.subtype) || typeLabel(event.type)}
        {amount ? ` · ${amount}` : ''}
      </span>
      {(event.parties || []).length > 0 && (
        <span className="company-page__parties">{event.parties.map((p) => p.name).join(', ')}</span>
      )}
      {webUrl(event.source_url) && (
        <a href={webUrl(event.source_url)} target="_blank" rel="noopener noreferrer" className="company-page__source">
          {event.source_title || 'Source'}
        </a>
      )}
    </li>
  );
}

function EventList({ events, empty, rates }) {
  if (events.length === 0) return <p className="company-page__empty">{empty}</p>;
  return (
    <ul className="company-page__list">
      {events.map((event) => (
        <EventItem key={event.id} event={event} rates={rates} />
      ))}
    </ul>
  );
}

export default async function CompanyPage(props) {
  const params = await props.params;
  if (!trackerIsPublic()) notFound(); // hidden until shadow mode ends (lib/trackerPublic.js)
  const company = await getCompanyBySlug(params.slug);
  if (!company) notFound();

  const [{ events, sources, articles }, rates] = await Promise.all([getCompanyActivity(params.slug), getDisplayRates()]);
  const funding = events.filter((e) => e.type === 'funding');
  // Deals, Fox and Lion articles and other outlets' headlines form one News
  // list, newest first. A deal's own source is not listed a second time.
  const deals = events.filter((e) => e.type === 'deal');
  const dealSources = new Set(deals.map((e) => e.source_url).filter(Boolean));
  const news = [
    ...deals.map((event) => ({ key: event.id, date: event.event_date, event })),
    ...articles.map((article) => ({ key: article.slug, date: article.published_at, article })),
    ...sources.filter((source) => !dealSources.has(source.url)).map((source) => ({ key: source.url, date: source.published_at, source })),
  ].sort((a, b) => String(b.date || '').slice(0, 10).localeCompare(String(a.date || '').slice(0, 10)));
  const total = totalRaised(events, rates);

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
        {webUrl(company.website) && (
          <div>
            <dt>Website</dt>
            <dd>
              <a href={webUrl(company.website)} target="_blank" rel="noopener noreferrer nofollow">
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
              {formatMoney(total.amount, total.currency)}
            </dd>
          </div>
        )}
      </dl>

      <div className="section-header">
        <h2 className="section-label">Funding</h2>
      </div>
      <EventList events={funding} rates={rates} empty="No funding rounds recorded yet." />

      <div className="section-header">
        <h2 className="section-label">News</h2>
      </div>
      {news.length === 0 ? (
        <p className="company-page__empty">No news recorded yet.</p>
      ) : (
        <ul className="company-page__list">
          {news.map(({ key, date, event, article, source }) => {
            if (event) return <EventItem key={key} event={event} rates={rates} />;
            return (
              <li key={key}>
                <span className="company-page__date">{formatEventDate(date)}</span>
                {article ? (
                  <>
                    <Link prefetch={false} href={`/news/${article.slug}`} className="company-page__what">
                      {article.title}
                    </Link>
                    <span className="company-page__parties">Fox and Lion</span>
                  </>
                ) : (
                  <>
                    <a href={webUrl(source.url)} target="_blank" rel="noopener noreferrer" className="company-page__what">
                      {source.title_en || source.url}
                    </a>
                    {source.outlet && <span className="company-page__parties">{source.outlet}</span>}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="company-page__note">
        Facts on this page come from the sources linked above. See our{' '}
        <Link prefetch={false} href="/tracker">tracker</Link> for every recorded round and deal.
      </p>
    </div>
  );
}
