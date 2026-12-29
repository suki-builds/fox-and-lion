import { cache } from 'react';
import Link from 'next/link';
import { PrismicRichText } from '@prismicio/react';
import { asText } from '@prismicio/client';
import JsonLd from '../../../../components/JsonLd';
import { articleJsonLd, breadcrumbJsonLd } from '../../../../lib/jsonLd';
import { getNewsList, getNewsBySlug, getLatestNews } from '../../../../lib/prismic';
import { buildMetadata, descriptionFromText } from '../../../../lib/seo';
import { getThumbnail, newsTitleImage } from '../../../../lib/newsThumbnails';
import { socialImageSrc } from '../../../../lib/prismicImage';
import { resolveSourceName } from '../../../../lib/format';
import { knownTags } from '../../../../lib/tags';
import { effectivePublishedAt, isArchived } from '../../../../lib/publishedDate';
import { extractYouTubeId } from '../../../../lib/youtube';
import YouTubeEmbed from '../../../../components/YouTubeEmbed';
import { sharedRichTextComponents } from '../../../../lib/richTextComponents';
import ShareButton from '../../../../components/ShareButton';
import PostEngagement from '../../../../components/PostEngagement';
import ViewTracker from '../../../../components/ViewTracker';
import CommentThread from '../../../../components/CommentThread';
import DefenceNewsList from '../../../../components/DefenceNewsList';
import TrackerArticle from '../../../../components/TrackerArticle';
import TopStories from '../../../../components/TopStories';
import { getTrackerArticle } from '../../../../lib/tracker';
import { pageMetadata } from '../../../../lib/seo';

// A published news post's body comes from Prismic and only changes when
// someone republishes it - which app/api/revalidate/route.js already
// handles on demand, per-post, from the Prismic webhook. An hourly window
// on top of that re-rendered all 355 prerendered pages on a rolling basis
// for content that had not changed, and set a ceiling of 355 regenerations
// an hour (8,520/day) that nothing on our side controlled: a crawler that
// decided to walk the archive hourly would have hit it without warning.
//
// A day keeps a safety net - if the webhook is ever misconfigured or fails
// silently, the site self-heals within 24h instead of serving stale posts
// forever - while cutting the worst case 24-fold. Set this to `false` to
// remove time-based regeneration entirely; correctness then depends solely
// on the webhook firing.
export const revalidate = 86400;

// generateMetadata and the page body below each need the same post and the
// same thumbnail, and each runs once per render - so without this every
// regeneration made two Prismic round-trips and two Supabase reads to
// fetch identical data. cache() dedupes them within a single render pass,
// halving the work of every regeneration that does still happen.
const getPost = cache(getNewsBySlug);
const getPostThumbnail = cache(getThumbnail);
const getTracker = cache(getTrackerArticle);

export async function generateStaticParams() {
  const posts = await getNewsList();
  return posts.map((post) => ({ slug: post.uid }));
}

export async function generateMetadata(props) {
  const params = await props.params;
  const post = await getPost(params.slug);
  if (!post) {
    // Not a human-written post: it may be an automated tracker article.
    const article = await getTracker(params.slug);
    if (!article) return { title: 'News' };
    return pageMetadata({ title: article.seo_title || article.title, description: article.seo_description, path: `/news/${article.slug}` });
  }

  // News has no cover_image field, so buildMetadata's usual meta_image ->
  // cover_image fallback has nothing to land on - give it the same
  // source-article/YouTube thumbnail the page body itself displays,
  // rather than shipping a social card with no image.
  // An uploaded Title Image wins over both.
  const titleImage = post.data.title_image?.url;
  const youtubeId = post.data.source_url ? extractYouTubeId(post.data.source_url) : null;
  const meta =
    !titleImage && !youtubeId && post.data.source_url
      ? await getPostThumbnail(post.uid, post.data.source_url)
      : null;
  const fallbackImage = titleImage
    ? socialImageSrc(titleImage)
    : youtubeId
      ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`
      : meta?.image || undefined;

  return buildMetadata({
    data: post.data,
    fallbackTitle: post.data.title,
    // The first sentences of the story, so a post with no hand-written
    // meta description still gets a real search snippet and share preview.
    fallbackDescription: descriptionFromText(asText(post.data.commentary)),
    fallbackImage,
    path: `/news/${post.uid}`,
    type: 'article',
    publishedTime: effectivePublishedAt(post),
    modifiedTime: post.last_publication_date,
  });
}

export default async function NewsDetailPage(props) {
  const params = await props.params;
  const post = await getPost(params.slug);

  if (!post) {
    const article = await getTracker(params.slug);
    if (article) return <TrackerArticle article={article} />;
    return (
      <div className="container page">
        <h1>Not found</h1>
        <p>This item does not exist or has been unpublished.</p>
      </div>
    );
  }

  const formattedDate = new Date(effectivePublishedAt(post)).toLocaleDateString(
    'en-GB',
    { day: 'numeric', month: 'long', year: 'numeric' }
  );
  const archived = isArchived(post);
  const postTags = knownTags(post.tags);
  const [meta, latestNews] = await Promise.all([
    post.data.source_url ? getPostThumbnail(post.uid, post.data.source_url) : null,
    getLatestNews(6),
  ]);
  const titleImage = newsTitleImage(post);
  const thumbnail = titleImage || meta?.image;
  const sourceName = post.data.source_url ? resolveSourceName(meta?.siteName, post.data.source_url) : null;
  const youtubeId = post.data.source_url ? extractYouTubeId(post.data.source_url) : null;
  // YouTube's own watch-page og:image sits far past scrapePageMeta's 100KB
  // read cap (YouTube front-loads a huge amount of inline JS/config before
  // its <meta> tags), so meta.image comes back empty for these — derive the
  // thumbnail directly from the video ID instead via YouTube's stable
  // thumbnail CDN, no page fetch needed at all. hqdefault is used (not
  // maxresdefault) since it's guaranteed to exist for every video.
  const youtubeThumbnail = youtubeId
    ? titleImage || `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`
    : null;

  // The main image (or video), and the optional Image Caption under it.
  // Without a caption the markup is exactly as before.
  const mainMedia = youtubeId ? (
    <YouTubeEmbed videoId={youtubeId} thumbnail={youtubeThumbnail} title={post.data.title} />
  ) : thumbnail ? (
    <a
      href={post.data.source_url}
      target="_blank"
      rel="noopener noreferrer"
      className="news-detail__image"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={thumbnail} alt={post.data.image_caption?.trim() || post.data.title} />
    </a>
  ) : null;
  const imageCaption = post.data.image_caption?.trim();

  const path = `/news/${post.uid}`;

  return (
    <div className="container page news-layout">
    <article className="news-layout__main">
      <JsonLd
        data={[
          articleJsonLd({
            type: 'NewsArticle',
            path,
            headline: post.data.title,
            description: post.data.meta_description || descriptionFromText(asText(post.data.commentary)),
            image: youtubeThumbnail || thumbnail,
            datePublished: effectivePublishedAt(post),
            dateModified: post.last_publication_date,
          }),
          breadcrumbJsonLd([
            { name: 'Home', path: '/' },
            { name: 'News', path: '/news' },
            { name: post.data.title, path },
          ]),
        ]}
      />
      {postTags.length > 0 && (
        <p className="news-detail__tags">
          {postTags.map((tag) => (
            <Link key={tag.slug} prefetch={false} href={`/news/tag/${tag.slug}`} className="category-tag">
              {tag.label}
            </Link>
          ))}
        </p>
      )}
      {post.data.source_url ? (
        <a
          href={post.data.source_url}
          target="_blank"
          rel="noopener noreferrer"
          className="news-detail__title-link"
        >
          <h1>{post.data.title}</h1>
        </a>
      ) : (
        <h1>{post.data.title}</h1>
      )}

      {mainMedia && imageCaption ? (
        <figure className="news-detail__figure">
          {mainMedia}
          <figcaption className="media-caption">{imageCaption}</figcaption>
        </figure>
      ) : (
        mainMedia
      )}

      <div className="article-meta">
        <div className="article-meta__block">
          <span className="article-meta__label">Date</span>
          <span className="article-meta__value">{formattedDate}</span>
        </div>
        <div className="article-meta__block">
          <span className="article-meta__label">Source</span>
          <span className="article-meta__value">
            <a href={post.data.source_url} target="_blank" rel="noopener noreferrer">
              {sourceName || post.data.source_url}
            </a>
          </span>
        </div>
        <div className="article-meta__block">
          <PostEngagement postUid={post.uid} postType="news" archived={archived} />
        </div>
        <div className="article-meta__block">
          <ShareButton postUid={post.uid} postType="news" compact />
        </div>
      </div>
      <ViewTracker postUid={post.uid} postType="news" />

      <div className="article-body">
        <PrismicRichText field={post.data.commentary} components={sharedRichTextComponents} />
      </div>

      <ShareButton postUid={post.uid} postType="news" />

      <CommentThread postUid={post.uid} postType="news" archived={archived} />

      {/* The latest stories as of this page's last build - so on an older
          post it can lag a new publish by up to the revalidate window
          above, since the webhook deliberately rebuilds only the post that
          changed, not every news page. */}
      <section className="more-news">
        <div className="section-header">
          <h2 className="section-label">More News</h2>
          <Link prefetch={false} href="/news" className="section-cta">
            View all news &#8599;&#xFE0E;
          </Link>
        </div>
        <DefenceNewsList posts={latestNews} excludeUid={post.uid} />
      </section>
    </article>
    <TopStories excludeUid={post.uid} />
    </div>
  );
}
