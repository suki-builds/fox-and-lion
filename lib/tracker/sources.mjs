// The fixed list of sources the tracker reads. It never searches the open
// web: to cover more, add a row here (or a social account to
// tracker_tracked_accounts). Every row was fetched and checked on
// 2026-12-13. Not used: GlobeNewswire (blocks automated requests),
// Business Wire (no reachable feed) and Sifted's defence-tech feed (403).
//
// rank (see tracker_sources in 0027): 1 company or investor release,
// 2 government, 3 trade press, 4 general press, 5 aggregator, 6 lead.
// defenceOnly: the feed is already about defence, so an item only needs a
// funding or deal term, not a defence term too.

const googleNews = (query, hl = 'en-GB', gl = 'GB', ceid = 'GB:en') =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;

export const SOURCES = [
  // Company and investor releases
  { key: 'prnewswire-aerospace-defense', name: 'PR Newswire: Aerospace & Defense', rank: 1, defenceOnly: true,
    url: 'https://www.prnewswire.com/rss/aerospace-defense-latest-news/aerospace-defense-latest-news-list.rss' },

  // Government
  { key: 'gov-uk-mod', name: 'UK Ministry of Defence', rank: 2, defenceOnly: true,
    url: 'https://www.gov.uk/government/organisations/ministry-of-defence.atom' },

  // Government notice APIs (structured; see lib/tracker/gov.mjs). Not RSS, so no free filter applies.
  { key: 'contracts-finder', name: 'UK Contracts Finder', rank: 2, kind: 'contracts-finder' },
  { key: 'ted-defence', name: 'EU TED (defence buyers)', rank: 2, kind: 'ted' },

  // Defence trade press
  { key: 'breaking-defense', name: 'Breaking Defense', rank: 3, defenceOnly: true, url: 'https://breakingdefense.com/feed/' },
  { key: 'defense-news', name: 'Defense News', rank: 3, defenceOnly: true, url: 'https://www.defensenews.com/arc/outboundfeeds/rss/' },
  { key: 'defense-one', name: 'Defense One', rank: 3, defenceOnly: true, url: 'https://www.defenseone.com/rss/all/' },
  { key: 'euro-sd', name: 'Euro-SD', rank: 3, defenceOnly: true, url: 'https://euro-sd.com/feed/' },
  { key: 'uk-defence-journal', name: 'UK Defence Journal', rank: 3, defenceOnly: true, url: 'https://ukdefencejournal.org.uk/feed/' },
  { key: 'defence-blog', name: 'Defence Blog', rank: 3, defenceOnly: true, url: 'https://defence-blog.com/feed/' },
  { key: 'army-technology', name: 'Army Technology', rank: 3, defenceOnly: true, url: 'https://www.army-technology.com/feed/' },
  { key: 'defense-post', name: 'The Defense Post', rank: 3, defenceOnly: true, url: 'https://www.thedefensepost.com/feed/' },

  // Startup and funding press (general: a defence term is also required)
  { key: 'sifted', name: 'Sifted', rank: 3, defenceOnly: false, url: 'https://sifted.eu/feed' },
  { key: 'tech-eu', name: 'Tech.eu', rank: 3, defenceOnly: false, url: 'https://tech.eu/feed/' },
  { key: 'eu-startups', name: 'EU-Startups', rank: 3, defenceOnly: false, url: 'https://www.eu-startups.com/feed/' },
  { key: 'techcrunch-startups', name: 'TechCrunch: Startups', rank: 3, defenceOnly: false, url: 'https://techcrunch.com/category/startups/feed/' },

  // Aggregator queries (Google News). Item links are Google redirects; the
  // extraction step resolves them for items that pass the filter.
  { key: 'gn-defence-funding', name: 'Google News: defence funding', rank: 5, defenceOnly: false,
    url: googleNews('defence startup raises funding') },
  { key: 'gn-defence-seed-series', name: 'Google News: defence seed and series rounds', rank: 5, defenceOnly: false,
    url: googleNews('defence tech "Series A" OR "Series B" OR "seed round"') },
  { key: 'gn-defence-contracts', name: 'Google News: defence contracts', rank: 5, defenceOnly: false,
    url: googleNews('defence contract awarded drone OR autonomous OR counter-drone') },
  { key: 'gn-korea', name: 'Google News: Korea', rank: 5, defenceOnly: false,
    url: googleNews('방산 스타트업 투자 유치', 'ko', 'KR', 'KR:ko') },
  { key: 'gn-japan', name: 'Google News: Japan', rank: 5, defenceOnly: false,
    url: googleNews('防衛 スタートアップ 資金調達', 'ja', 'JP', 'JP:ja') },
];

// Social accounts become leads (rank 6). Handles come from the
// tracker_tracked_accounts table, so adding one needs no code change.
//   bluesky:  handle like 'name.bsky.social'
//   mastodon: 'user@instance.social'
export function socialSource(account) {
  const handle = String(account.handle || '').trim();
  if (account.platform === 'bluesky' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(handle)) {
    return { key: `bluesky:${handle}`, name: `Bluesky @${handle}`, rank: 6, defenceOnly: false, platform: 'bluesky',
      url: `https://bsky.app/profile/${handle}/rss` };
  }
  const m = /^([a-z0-9_]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(handle);
  if (account.platform === 'mastodon' && m) {
    return { key: `mastodon:${handle}`, name: `Mastodon ${handle}`, rank: 6, defenceOnly: false, platform: 'mastodon',
      url: `https://${m[2]}/@${m[1]}.rss` };
  }
  return null;
}
