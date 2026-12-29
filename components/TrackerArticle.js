import Link from 'next/link';
import JsonLd from './JsonLd';
import ShareButton from './ShareButton';
import PostEngagement from './PostEngagement';
import ViewTracker from './ViewTracker';
import CommentThread from './CommentThread';
import TopStories from './TopStories';
import { articleJsonLd, breadcrumbJsonLd } from '../lib/jsonLd';
import { isOlderThanDays, ARCHIVE_AFTER_DAYS } from '../lib/publishedDate';

// A paragraph with the company's name turned into a link to its page (only
// when the page is approved: company_slug is empty otherwise), first mention only.
function Paragraph({ text, companyName, companySlug }) {
  const at = companySlug && companyName ? text.indexOf(companyName) : -1;
  if (at === -1) return <p>{text}</p>;
  return (
    <p>
      {text.slice(0, at)}
      <Link prefetch={false} href={`/companies/${companySlug}`}>{companyName}</Link>
      {text.slice(at + companyName.length)}
    </p>
  );
}

// An automated Fox and Lion Tracker article about a funding round or deal.
// Comments, votes and views use the existing 'news' mechanism, keyed by slug.
export default function TrackerArticle({ article }) {
  const path = `/news/${article.slug}`;
  const date = new Date(article.published_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const archived = isOlderThanDays(article.published_at, ARCHIVE_AFTER_DAYS.news);
  const paragraphs = (article.body || '').split(/\n{2,}/).filter(Boolean);

  return (
    <div className="container page news-layout">
    <article className="news-layout__main">
      <JsonLd
        data={[
          articleJsonLd({
            type: 'NewsArticle', path, headline: article.title, description: article.seo_description,
            datePublished: article.published_at, author: undefined,
          }),
          breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'News', path: '/news' }, { name: article.title, path }]),
        ]}
      />
      {(article.tags || []).length > 0 && (
        <p className="news-detail__tags">
          {article.tags.map((tag) => (
            <Link key={tag.slug} prefetch={false} href={`/news/tag/${tag.slug}`} className="category-tag">{tag.label}</Link>
          ))}
        </p>
      )}
      <h1>{article.title}</h1>

      <div className="article-meta">
        <div className="article-meta__block">
          <span className="article-meta__label">Date</span>
          <span className="article-meta__value">{date}</span>
        </div>
        <div className="article-meta__block">
          <span className="article-meta__label">By</span>
          <span className="article-meta__value">{article.byline === 'Fox and Lion Funding Desk' ? 'Fox and Lion Tracker' : article.byline}</span>
        </div>
        <div className="article-meta__block">
          <PostEngagement postUid={article.slug} postType="news" archived={archived} />
        </div>
        <div className="article-meta__block">
          <ShareButton postUid={article.slug} postType="news" compact />
        </div>
      </div>
      <ViewTracker postUid={article.slug} postType="news" />

      {article.is_updated && article.update_note && <p className="tracker-article__updated">{article.update_note}</p>}

      <div className="article-body">
        {paragraphs.map((p, i) => <Paragraph key={i} text={p} companyName={article.company_name} companySlug={article.company_slug} />)}
      </div>

      <p className="tracker-article__disclosure">
        Written automatically from public sources by the Fox and Lion Tracker.{' '}
        <Link prefetch={false} href="/methodology">How this works, and how to ask for a correction</Link>.
      </p>

      <ShareButton postUid={article.slug} postType="news" />
      <CommentThread postUid={article.slug} postType="news" archived={archived} />
    </article>
    <TopStories excludeUid={article.slug} />
    </div>
  );
}
