import { Libre_Caslon_Text, Schibsted_Grotesk, Source_Sans_3 } from 'next/font/google';
import './globals.css';
import SiteHeader from '../components/SiteHeader';
import { trackerIsPublic } from '../lib/trackerPublic';
import SiteFooter from '../components/SiteFooter';
import AdBanner from '../components/AdBanner';
import PrefetchOnIntent from '../components/PrefetchOnIntent';
import CookieBanner from '../components/CookieBanner';
import EventPopup from '../components/EventPopup';
import { Analytics } from '@vercel/analytics/next';
import JsonLd from '../components/JsonLd';
import { organizationJsonLd, websiteJsonLd } from '../lib/jsonLd';

// Next 15 stopped caching fetches unless asked. Without this, building the
// ~1,000 pages sends every Prismic and Supabase request afresh, which timed the
// database out. Cached responses still expire with each page's revalidate.
export const fetchCache = 'default-cache';

// Serif for headlines — Caslon, the typeface of 18th-century British
// printing, in its regular weight: reserved and a little old, rather than
// the fashionable display serifs. Bold is loaded only for <strong> inside a
// heading; headings themselves are set at 400 (see globals.css).
const caslon = Libre_Caslon_Text({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-display',
  display: 'swap',
});

// Grotesque for eyebrows, section labels, buttons, sources, dates and the
// mobile tab bar. Variable, so any weight the CSS asks for is available.
const schibsted = Schibsted_Grotesk({
  subsets: ['latin'],
  variable: '--font-label',
  display: 'swap',
});

// Clean sans for body copy — needs to stay legible at length, not stylised.
const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  weight: ['400', '600'],
  variable: '--font-body',
  display: 'swap',
});

const SITE_DESCRIPTION = 'UK and European defence technology analysis, news, and jobs.';

// The image used for the homepage and for any page that can't resolve one
// of its own (see lib/seo.js).
//
// Without this the site shipped no og:image at all, so link previews fell
// back to whatever a scraper found first in the DOM - which, because
// <AdBanner /> sits directly under the header in this layout, was the
// advertiser's banner. Sharing the homepage previewed as someone else's
// advert. Any article whose own image failed to resolve did the same.
//
// Flattened to RGB when it was added: it arrived as RGBA, and although its
// alpha was fully opaque (so nothing changed visually), some scrapers
// render PNG transparency as flat black or white rather than compositing
// it. Keep any replacement 1200x630 and without an alpha channel.
export const DEFAULT_SOCIAL_IMAGE = '/og-default.png';

export const metadata = {
  // Needed so the root-relative og:image/twitter:image URLs (see
  // lib/seo.js) resolve to absolute URLs - required by the OG/Twitter
  // spec, which crawlers won't resolve relative to the page themselves.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://foxandlion.pub'),
  // `template` appends the brand to every page title that sets a plain
  // string, so pages write "About" rather than "About — Fox and Lion".
  // `default` is what the homepage (and any page with no title) gets.
  title: {
    default: 'Fox and Lion — UK and European Defence Technology News, Analysis and Jobs',
    template: '%s — Fox and Lion',
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'Fox and Lion',
    title: 'Fox and Lion',
    description: SITE_DESCRIPTION,
    locale: 'en_GB',
    images: [{ url: DEFAULT_SOCIAL_IMAGE, width: 1200, height: 630, alt: 'Fox and Lion' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Fox and Lion',
    description: SITE_DESCRIPTION,
    images: [DEFAULT_SOCIAL_IMAGE],
  },
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${caslon.variable} ${schibsted.variable} ${sourceSans.variable}`}
    >
      <head>
        {/* Lets browsers and feed readers find the RSS feed from any page. */}
        <link rel="alternate" type="application/rss+xml" title="Fox and Lion" href="/feed.xml" />
      </head>
      <body>
        <JsonLd data={[organizationJsonLd(SITE_DESCRIPTION), websiteJsonLd(SITE_DESCRIPTION)]} />
        <SiteHeader showTracker={trackerIsPublic()} />
        <AdBanner />
        <main>{children}</main>
        <SiteFooter />
        <CookieBanner />
        <EventPopup />
        <PrefetchOnIntent />
        <Analytics />
      </body>
    </html>
  );
}
