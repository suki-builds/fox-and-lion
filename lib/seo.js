import { isFilled } from '@prismicio/client';
import { socialImageSrc } from './prismicImage';

// Kept in step with app/layout.js - see the note on DEFAULT_SOCIAL_IMAGE there.
const DEFAULT_SOCIAL_IMAGE = '/og-default.png';

// Builds a Next.js Metadata object from a Prismic document's SEO &
// Metadata tab (meta_title/meta_description/meta_image, built into
// Prismic's page type) plus our own custom seo_twitter_card/seo_no_index
// fields (Prismic has no built-in equivalent for those), falling back to
// page-specific defaults when an editor hasn't filled them in. Pass the
// document's `data` object directly. `fallbackImage` is a plain URL (not
// a Prismic image field) for callers that have their own last-resort
// image - e.g. News posts, which have no cover_image field and instead
// fall back to a thumbnail scraped from the source article/YouTube.
//
// `path` makes the canonical URL (and og:url) - without one, tracking-param
// variants of a page were all separate URLs to a search engine. `type`,
// `publishedTime`, `modifiedTime` and `authors` upgrade og:type to article.
// fallbackTitle should NOT carry the " — Fox and Lion" suffix: the title
// template in app/layout.js adds it. An editor-set meta_title is used as
// typed (absolute), as it was before the template existed.
export function buildMetadata({
  data,
  fallbackTitle,
  fallbackDescription,
  fallbackImage,
  path,
  type,
  publishedTime,
  modifiedTime,
  authors,
}) {
  const title = data?.meta_title || fallbackTitle;
  const description = data?.meta_description || fallbackDescription || undefined;

  // meta_image lets editors pick a crop/image specifically for social
  // sharing; most documents won't bother, so fall back to cover_image
  // (analysis_post only - news_post has no cover_image field), then to
  // fallbackImage, rather than shipping a share preview with no image at
  // all. cover_image is displayed on-page at its own native aspect ratio
  // (see lib/prismicImage.js's coverImageSrc) rather than Open Graph's
  // expected 1200x630, so it's run through socialImageSrc()'s fixed crop
  // here instead. fallbackImage is left untouched instead - it's an
  // arbitrary external URL (not hosted on Prismic), so it can't be run
  // through that same crop, and it may be a signed URL that a stray query
  // param would invalidate.
  let imageUrl;
  let imageWidth;
  let imageHeight;
  let imageAlt;
  if (isFilled.image(data?.meta_image)) {
    // Root-relative - resolved to an absolute URL against metadataBase (see
    // app/layout.js) since og:image/twitter:image require a fully-qualified
    // URL.
    imageUrl = data.meta_image.url;
    imageWidth = data.meta_image.dimensions?.width;
    imageHeight = data.meta_image.dimensions?.height;
    imageAlt = data.meta_image.alt || title;
  } else if (isFilled.image(data?.cover_image)) {
    imageUrl = socialImageSrc(data.cover_image.url);
    imageWidth = 1200;
    imageHeight = 630;
    imageAlt = data.cover_image.alt || title;
  } else if (fallbackImage) {
    imageUrl = fallbackImage;
    imageAlt = title;
  } else {
    // Nothing document-specific resolved - a News post whose source-article
    // scrape came back empty, say. Returning no image here doesn't mean
    // "no preview image", it means the scraper picks one out of the page
    // itself, and the first thing it finds is the ad banner. So always ship
    // something deliberate.
    imageUrl = DEFAULT_SOCIAL_IMAGE;
    imageWidth = 1200;
    imageHeight = 630;
    imageAlt = 'Fox and Lion';
  }

  return {
    title: data?.meta_title ? { absolute: data.meta_title } : title,
    description,
    alternates: path ? { canonical: path } : undefined,
    robots: data?.seo_no_index ? { index: false, follow: false } : undefined,
    openGraph: {
      type: type === 'article' ? 'article' : 'website',
      siteName: 'Fox and Lion',
      url: path,
      locale: 'en_GB',
      ...(type === 'article'
        ? { publishedTime, modifiedTime: modifiedTime || publishedTime, authors }
        : {}),
      title,
      description,
      images: imageUrl
        ? [{ url: imageUrl, width: imageWidth, height: imageHeight, alt: imageAlt }]
        : undefined,
    },
    twitter: {
      card: data?.seo_twitter_card || (imageUrl ? 'summary_large_image' : 'summary'),
      title,
      description,
      images: imageUrl ? [imageUrl] : undefined,
    },
  };
}

// A short plain-text description from longer copy: the first ~155
// characters, cut at a sentence end if one falls late enough, else at a
// word boundary. For documents whose editors haven't written a
// meta_description.
export function descriptionFromText(text, max = 155) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean || undefined;
  const slice = clean.slice(0, max);
  const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
  if (sentenceEnd >= 80) return slice.slice(0, sentenceEnd + 1);
  return `${slice.slice(0, slice.lastIndexOf(' ')).replace(/[,;:\-–—]+$/, '')}…`;
}

// Metadata for the static pages (About, Contact, list pages, guides,
// legal). Setting openGraph on a page replaces the root layout's
// wholesale rather than merging, so the default share image has to be
// restated here or those pages lose it.
export function pageMetadata({ title, description, path, noIndex = false }) {
  const ogTitle = `${title} — Fox and Lion`;
  return {
    title,
    description,
    alternates: { canonical: path },
    robots: noIndex ? { index: false, follow: false } : undefined,
    openGraph: {
      type: 'website',
      siteName: 'Fox and Lion',
      url: path,
      locale: 'en_GB',
      title: ogTitle,
      description,
      images: [{ url: DEFAULT_SOCIAL_IMAGE, width: 1200, height: 630, alt: 'Fox and Lion' }],
    },
    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description,
      images: [DEFAULT_SOCIAL_IMAGE],
    },
  };
}
