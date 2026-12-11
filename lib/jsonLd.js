import { absoluteUrl, SITE_URL } from './siteUrl';

// Social profiles - kept in step with components/SiteFooter.js. Search
// engines and AI answer engines use these (Organization.sameAs) to tie the
// site to the same entity on other platforms.
export const SOCIAL_PROFILES = [
  'https://x.com/VulpesetLeo',
  'https://bsky.app/profile/foxandlion.bsky.social',
  'https://www.linkedin.com/company/fox-and-lion/',
  'https://www.instagram.com/vulpesetleo',
];

export const ORGANIZATION_ID = `${SITE_URL}/#organization`;

export function organizationJsonLd(description) {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    '@id': ORGANIZATION_ID,
    name: 'Fox and Lion',
    url: SITE_URL,
    logo: { '@type': 'ImageObject', url: absoluteUrl('/logo.png') },
    description,
    // Taken from the About page's "What We Cover" - the topics and region
    // the publication is a source for.
    knowsAbout: [
      'Defence technology',
      'Defence procurement',
      'Defence venture capital and funding',
      'Defence industrial base',
    ],
    areaServed: ['United Kingdom', 'Europe'],
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'editorial',
      url: absoluteUrl('/contact'),
    },
    sameAs: SOCIAL_PROFILES,
  };
}

export function websiteJsonLd(description) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: 'Fox and Lion',
    url: SITE_URL,
    description,
    inLanguage: 'en-GB',
    publisher: { '@id': ORGANIZATION_ID },
  };
}

// items: [{ name, path }] from the home page down to the current page.
export function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

const publisher = { '@type': 'NewsMediaOrganization', '@id': ORGANIZATION_ID, name: 'Fox and Lion' };

// News and Analysis share the same shape. `author` is an optional plain
// name; without one the house is the author, which is true of every
// rewritten news item.
export function articleJsonLd({ type, path, headline, description, image, datePublished, dateModified, author }) {
  return {
    '@context': 'https://schema.org',
    '@type': type,
    headline,
    description: description || undefined,
    image: image ? [absoluteUrl(image)] : undefined,
    datePublished: datePublished || undefined,
    dateModified: dateModified || datePublished || undefined,
    mainEntityOfPage: { '@type': 'WebPage', '@id': absoluteUrl(path) },
    author: author ? { '@type': 'Person', name: author } : publisher,
    publisher,
    inLanguage: 'en-GB',
  };
}

const EMPLOYMENT_TYPES = {
  'full-time': 'FULL_TIME',
  fulltime: 'FULL_TIME',
  'full time': 'FULL_TIME',
  permanent: 'FULL_TIME',
  'part-time': 'PART_TIME',
  parttime: 'PART_TIME',
  'part time': 'PART_TIME',
  contract: 'CONTRACTOR',
  contractor: 'CONTRACTOR',
  temporary: 'TEMPORARY',
  intern: 'INTERN',
  internship: 'INTERN',
};

// "London, United Kingdom; Berlin, Germany" -> PostalAddress list. Only
// emitted when there's a real place; Remote-only roles use
// jobLocationType instead.
function jobLocations(location) {
  if (!location || /^remote$/i.test(location.trim())) return [];
  return location
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      // "Remote, France" is a workplace type plus a country, not a city.
      const pieces = part.split(',').map((p) => p.trim()).filter((p) => p && !/^remote$/i.test(p));
      if (pieces.length === 0) return null;
      const address = { '@type': 'PostalAddress' };
      if (pieces.length >= 2) {
        address.addressLocality = pieces.slice(0, -1).join(', ');
        address.addressCountry = pieces[pieces.length - 1];
      } else {
        address.addressCountry = pieces[0];
      }
      return { '@type': 'Place', address };
    })
    .filter(Boolean);
}

export function jobPostingJsonLd({ job, path }) {
  const places = jobLocations(job.location);
  const remote = job.workplaceType === 'Remote';
  const employmentType = job.employmentType
    ? EMPLOYMENT_TYPES[job.employmentType.toLowerCase().trim()]
    : undefined;

  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title,
    description: job.descriptionHtml || job.title,
    datePosted: job.postedAt || undefined,
    employmentType,
    hiringOrganization: {
      '@type': 'Organization',
      name: job.company,
      sameAs: job.companyDomain ? `https://${job.companyDomain}` : undefined,
    },
    // Google wants a physical jobLocation for on-site/hybrid roles, and for
    // remote ones an applicantLocationRequirements country instead.
    jobLocation: !remote && places.length > 0 ? (places.length === 1 ? places[0] : places) : undefined,
    jobLocationType: remote ? 'TELECOMMUTE' : undefined,
    applicantLocationRequirements: remote
      ? places
          .map((place) => place.address.addressCountry)
          .filter(Boolean)
          .map((name) => ({ '@type': 'Country', name }))
      : undefined,
    directApply: false,
    url: absoluteUrl(path),
  };
}

// Serialises for a <script type="application/ld+json">. "<" is escaped so a
// job description or headline containing "</script>" can't break out of the
// tag - this is untrusted third-party text for ATS jobs.
export function serializeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
