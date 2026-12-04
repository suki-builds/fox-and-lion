'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { CONSENT_CHANGED_EVENT, getConsent } from '../lib/cookieConsent';

// A small card in the corner advertising an upcoming Fox and Lion event.
// Deliberately not a full-screen overlay: it doesn't block reading, and
// Google demotes pages with intrusive interstitials on mobile.
//
// To run it for a new event, change EVENT below (use a new id so people who
// closed the last one see the new one). It switches itself off after
// `endsAt`, so an old event never lingers.
const EVENT = {
  id: 'defence-tech-drinks-2027-01',
  url: 'https://luma.com/ray6wz9t?tk=QatvtY',
  image: '/events/defence-tech-drinks-2027-01-21.png',
  imageAlt: 'Fox and Lion Defence Tech Drinks, 21 January, London',
  title: 'Defence Tech Drinks',
  when: 'Thursday 21 January 2027 · London',
  blurb:
    'An evening of networking with defence tech founders, investors, policymakers, and ecosystem partners, focused on what Britain needs.',
  note: 'Spaces are limited.',
  endsAt: '2027-01-22T00:00:00Z',
};

// Seconds after the page loads (and after the cookie banner is dealt with)
// before the card appears.
const DELAY_MS = 4000;

// Pages where it would get in the way.
const HIDDEN_ON = ['/sign-in', '/moderation', '/account'];

// Closing hides it for the rest of the visit (sessionStorage). Ticking
// "Don't show again today" hides it until tomorrow: today's date goes into
// localStorage, and a different date counts as not dismissed, so it resets
// every day by itself. Stored only because the visitor asked for it to go
// away, so neither needs cookie consent.
const SESSION_KEY = `fl_event_closed:${EVENT.id}`;
const TODAY_KEY = `fl_event_hidden_on:${EVENT.id}`;

// The visitor's own calendar date, so "today" ends at their midnight.
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function wasDismissed() {
  try {
    return (
      window.sessionStorage.getItem(SESSION_KEY) === '1' ||
      window.localStorage.getItem(TODAY_KEY) === today()
    );
  } catch {
    return false;
  }
}

export default function EventPopup() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [hideToday, setHideToday] = useState(false);
  // Read by close(), which the Escape handler holds from an earlier render.
  const hideTodayRef = useRef(false);
  const hiddenHere = HIDDEN_ON.some((path) => pathname?.startsWith(path));

  useEffect(() => {
    if (hiddenHere || Date.now() > Date.parse(EVENT.endsAt) || wasDismissed()) return undefined;
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setOpen(true), DELAY_MS);
    };
    // Wait for the cookie banner to be answered so the two never stack.
    if (getConsent() !== null) schedule();
    window.addEventListener(CONSENT_CHANGED_EVENT, schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(CONSENT_CHANGED_EVENT, schedule);
    };
  }, [hiddenHere]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  function close() {
    setOpen(false);
    try {
      window.sessionStorage.setItem(SESSION_KEY, '1');
      if (hideTodayRef.current) window.localStorage.setItem(TODAY_KEY, today());
    } catch {
      // Storage blocked - it will just show again on the next page.
    }
  }

  function toggleHideToday(event) {
    hideTodayRef.current = event.target.checked;
    setHideToday(event.target.checked);
  }

  if (!open || hiddenHere) return null;

  return (
    <aside className="event-popup" role="dialog" aria-labelledby="event-popup-title">
      <div className="event-popup__bar">
        <p className="event-popup__eyebrow">Event</p>
        <button type="button" className="event-popup__close" aria-label="Close" onClick={close}>
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <a
        href={EVENT.url}
        target="_blank"
        rel="noopener noreferrer"
        className="event-popup__image"
        aria-label={`${EVENT.title}: register on Luma (opens in a new tab)`}
      >
        <Image
          src={EVENT.image}
          alt={EVENT.imageAlt}
          width={1600}
          height={1600}
          sizes="(max-width: 640px) 120px, 320px"
        />
      </a>
      <div className="event-popup__body">
        {/* The poster already shows the title, so it's for screen readers only. */}
        <h2 id="event-popup-title" className="event-popup__title">
          {EVENT.title}
        </h2>
        <p className="event-popup__when">{EVENT.when}</p>
        <p className="event-popup__blurb">{EVENT.blurb}</p>
        <p className="event-popup__note">{EVENT.note}</p>
        <a
          href={EVENT.url}
          target="_blank"
          rel="noopener noreferrer"
          className="event-popup__cta"
        >
          Join the event &rarr;
        </a>
        <label className="event-popup__hide-today">
          <input type="checkbox" checked={hideToday} onChange={toggleHideToday} />
          <span>Don&rsquo;t show again today</span>
        </label>
      </div>
    </aside>
  );
}
