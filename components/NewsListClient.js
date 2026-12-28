'use client';

import { useMemo, useState } from 'react';
import PostCard from './PostCard';
import PostEngagement from './PostEngagement';
import PostStatsProvider from './PostStatsProvider';

// Shows PAGE_SIZE items and reveals PAGE_SIZE more per click. The page is sent
// with the first batch only; the rest of the list is fetched from moreUrl the
// first time "Load more" is pressed.
const PAGE_SIZE = 20;

export default function NewsListClient({ posts: firstPosts, total, moreUrl }) {
  const [posts, setPosts] = useState(firstPosts);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [complete, setComplete] = useState(firstPosts.length >= total);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const visiblePosts = posts.slice(0, visibleCount);
  const hasMore = visibleCount < (complete ? posts.length : total);

  async function loadMore() {
    if (!complete) {
      setLoading(true);
      setFailed(false);
      try {
        const response = await fetch(moreUrl);
        if (!response.ok) throw new Error(response.status);
        const all = await response.json();
        // The list is cached separately from the page, so keep anything only
        // the page has rather than letting it disappear.
        const listed = new Set(all.map((post) => post.id));
        setPosts([...firstPosts.filter((post) => !listed.has(post.id)), ...all].sort((a, b) => new Date(b.date) - new Date(a.date)));
        setComplete(true);
      } catch {
        setFailed(true);
        setLoading(false);
        return;
      }
      setLoading(false);
    }
    setVisibleCount((count) => count + PAGE_SIZE);
  }

  // Stats (views/comments/shares/score) were baked into the page at last
  // ISR regeneration - up to an hour stale - and carry no myVote at all,
  // since resolving that server-side would drop this page out of ISR. The
  // provider refetches both client-side in one batched query. Only covers
  // the currently-revealed posts, re-running (and covering the
  // newly-revealed batch too) each time "Load more" changes visibleCount.
  const initialStats = useMemo(() => {
    const map = {};
    posts.forEach((post) => {
      map[post.uid] = post.stats;
    });
    return map;
  }, [posts]);
  const visibleUids = useMemo(() => visiblePosts.map((post) => post.uid), [visiblePosts]);

  return (
    <PostStatsProvider postType="news" uids={visibleUids} initialStats={initialStats}>
      <div className="post-grid" style={{ marginTop: '2rem' }}>
        {visiblePosts.length === 0 && (
          <p style={{ padding: '1.5rem' }}>Nothing published yet.</p>
        )}
        {visiblePosts.map((post) => (
          <PostCard
            key={post.id}
            href={post.href}
            date={post.date}
            title={post.title}
            category={post.category}
            sourceUrl={post.sourceUrl}
            sourceName={post.sourceName}
            coverImageUrl={post.coverImageUrl}
            compact
            engagement={
              <PostEngagement postUid={post.uid} postType="news" archived={post.archived} />
            }
          />
        ))}
      </div>
      {failed && <p style={{ textAlign: 'center' }}>Couldn’t load more. Please try again.</p>}
      {hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '2rem' }}>
          <button
            type="button"
            className="load-more-button"
            onClick={loadMore}
            disabled={loading}
          >
            {loading ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </PostStatsProvider>
  );
}
