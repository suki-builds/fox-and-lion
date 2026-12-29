'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

// Shown only on wide screens (see .news-layout in globals.css), so the list
// is not fetched at all on phones.
export default function TopStories({ excludeUid }) {
  const [stories, setStories] = useState([]);

  useEffect(() => {
    if (!window.matchMedia('(min-width: 1024px)').matches) return;
    fetch('/api/top-stories')
      .then((response) => (response.ok ? response.json() : []))
      .then(setStories)
      .catch(() => {});
  }, []);

  const shown = stories.filter((story) => story.uid !== excludeUid).slice(0, 6);

  return (
    <aside className="top-stories" aria-label="Top stories">
      {shown.length > 0 && (
        <>
          <h2 className="section-label">Top Stories</h2>
          <ul className="top-stories__list">
            {shown.map((story) => (
              <li key={story.uid}>
                <Link prefetch={false} href={`/news/${story.uid}`} className="top-stories__item">
                  {story.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={story.image}
                      alt=""
                      loading="lazy"
                      className="top-stories__image"
                      onError={(event) => { event.currentTarget.style.display = 'none'; }}
                    />
                  )}
                  <span className="top-stories__title">{story.title}</span>
                  <span className="top-stories__date">
                    {new Date(story.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}
