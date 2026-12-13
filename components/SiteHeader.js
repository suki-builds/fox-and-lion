'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import SearchOverlay from './SearchOverlay';
import SearchIcon from './SearchIcon';
import { createClient } from '../lib/supabase/client';

// Mobile shows every section as a tab under the masthead instead of a
// hamburger menu - the logo is the way home. Desktop keeps the original
// inline links (see globals.css, which switches between the two at 1200px - the
// desktop row of five links needs that much width).
const TABS = [
  { href: '/analysis', label: 'Analysis' },
  { href: '/news', label: 'News' },
  { href: '/tracker', label: 'Tracker' },
  { href: '/careers', label: 'Careers' },
  { href: '/submission-portal', label: 'Pitch' },
  { href: '/submission-guidelines', label: 'Guide' },
];

function isActive(pathname, href) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function SiteHeader({ showTracker = false }) {
  const pathname = usePathname() || '/';
  // The Tracker tab stays hidden until the tracker is public (lib/trackerPublic.js).
  const tabs = TABS.filter((tab) => showTracker || tab.href !== '/tracker');
  const [searchOpen, setSearchOpen] = useState(false);
  const [user, setUser] = useState(null);

  // Client-side, not read in a Server Component - most pages on this site
  // rely on ISR (revalidate = 3600); reading auth cookies anywhere in the
  // server render tree would force every page dynamic just to show a
  // header avatar. Costs a brief signed-out flash on load instead.
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const avatarUrl = user?.user_metadata?.avatar_url || user?.user_metadata?.picture;
  // LinkedIn accounts don't always come with a photo - fall back to an initial.
  const initial = (user?.user_metadata?.full_name || user?.user_metadata?.name || user?.email || '?')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <header className="site-header">
      <div className="site-header__masthead">
        <Link prefetch={false} href="/" className="site-header__logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Fox and Lion" className="site-header__logo-img" />
        </Link>
        {/* Desktop only - see the tab bar below for mobile. */}
        <nav className="site-header__nav">
          <Link prefetch={false} href="/analysis">Analysis</Link>
          <Link prefetch={false} href="/news">News</Link>
          {showTracker && <Link prefetch={false} href="/tracker">Tracker</Link>}
          <Link prefetch={false} href="/careers">Careers</Link>
          <Link prefetch={false} href="/submission-portal">Submit a Pitch</Link>
          <Link prefetch={false} href="/submission-guidelines">Submissions Guidelines</Link>
        </nav>
        <div className="site-header__actions">
          {user ? (
            <Link prefetch={false} href="/account" className="site-header__avatar-link" aria-label="Account">
              {avatarUrl ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {/* referrerPolicy is required - Google's photo CDN
                      (lh3.googleusercontent.com) can reject the request based
                      on the page's Referer header without it. */}
                  <img
                    src={avatarUrl}
                    alt=""
                    className="site-header__avatar"
                    referrerPolicy="no-referrer"
                  />
                </>
              ) : (
                <span className="site-header__avatar site-header__avatar--initial" aria-hidden="true">
                  {initial}
                </span>
              )}
            </Link>
          ) : (
            <Link prefetch={false} href="/sign-in" className="site-header__sign-in">
              Sign In
            </Link>
          )}
          <button
            type="button"
            className="site-header__search"
            aria-label="Search"
            onClick={() => setSearchOpen(true)}
          >
            <SearchIcon className="site-header__search-icon" />
          </button>
        </div>
      </div>

      <nav className="site-header__tabs" aria-label="Sections">
        {tabs.map(({ href, label }) => {
          const active = isActive(pathname, href);
          return (
            <Link prefetch={false}
              key={href}
              href={href}
              className={`site-header__tab${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
    </header>
  );
}
