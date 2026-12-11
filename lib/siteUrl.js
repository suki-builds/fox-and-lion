// The site's canonical origin, without a trailing slash. One definition for
// the sitemap, structured data and anywhere else that needs an absolute URL
// (metadataBase in app/layout.js reads the same env var).
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://foxandlion.pub').replace(/\/+$/, '');

export function absoluteUrl(path = '/') {
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}
