'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Links on this site switch off Next's automatic prefetching (prefetch={false}),
// which would fetch every page linked on screen. This fetches a page only when
// someone shows they are about to open it (pointer over it, finger down or
// keyboard focus), so it is usually ready by the time they click.
const SKIP = /^\/(api|auth|account|moderation)(\/|$)/;

export default function PrefetchOnIntent() {
  const router = useRouter();

  useEffect(() => {
    const prefetch = (event) => {
      const link = event.target.closest?.('a[href]');
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (SKIP.test(url.pathname)) return;
      router.prefetch(url.pathname + url.search);
    };
    const events = ['pointerover', 'touchstart', 'focusin'];
    events.forEach((name) => document.addEventListener(name, prefetch, { passive: true }));
    return () => events.forEach((name) => document.removeEventListener(name, prefetch));
  }, [router]);

  return null;
}
