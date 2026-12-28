'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Links on this site switch off Next's automatic prefetching (prefetch={false}),
// which would fetch every page linked on screen. This fetches a page only when
// someone shows they are about to open it (pointer over it, finger down or
// keyboard focus), so it is usually ready by the time they click.
const SKIP = /^\/(api|auth|account|moderation)(\/|$)/;
// Files rather than pages. Listed by name because article addresses contain dots.
const FILE = /\.(png|jpe?g|gif|svg|webp|ico|pdf|xml|txt|json)$/i;
// How long a pointer or focus must rest on a link, so that passing over a list
// does not fetch every page in it.
const DWELL_MS = 100;

export default function PrefetchOnIntent() {
  const router = useRouter();

  useEffect(() => {
    let timer;
    let current;
    const prefetch = (event) => {
      const link = event.target.closest?.('a[href]');
      if (link === current) return; // still on the same link
      current = link;
      clearTimeout(timer);
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (SKIP.test(url.pathname) || FILE.test(url.pathname)) return;
      timer = setTimeout(() => router.prefetch(url.pathname + url.search), event.type === 'touchstart' ? 0 : DWELL_MS);
    };
    const events = ['pointerover', 'touchstart', 'focusin'];
    events.forEach((name) => document.addEventListener(name, prefetch, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((name) => document.removeEventListener(name, prefetch));
    };
  }, [router]);

  return null;
}
