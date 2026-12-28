// Until this existed, foxandlion.pub/robots.txt 404'd - nothing told a
// crawler what was and wasn't worth fetching.
//
// Note what is NOT disallowed here: /careers/anduril/ and
// /careers/palantir/, the retired slugs that generate nearly all of this
// site's crawler load. Blocking them in robots.txt would stop the requests
// but also stop crawlers ever seeing the 410 Gone that middleware.ts now
// returns for them - and a URL blocked before it can be fetched stays in
// the index rather than being dropped from it. The 410 is what actually
// gets them de-listed, and it already costs nothing (middleware answers it
// without ever invoking the page function). Once they've aged out of the
// major indexes, adding
//     { userAgent: '*', disallow: ['/careers/anduril/', '/careers/palantir/'] }
// stops even those edge requests. Doing it now would trade a permanent
// index entry for a marginal saving.
import { SITE_URL } from '../lib/siteUrl';

// AI crawlers, named explicitly. Search/answer bots fetch a page when a
// user asks a question and cite it - that is the visibility we want, so they
// are allowed by name rather than left to the wildcard. Training crawlers
// are listed separately so that deciding to opt out of model training
// later is a one-line move: delete the bot from AI_TRAINING_BOTS and add it
// to a { userAgent, disallow: '/' } rule.
const AI_ANSWER_BOTS = [
  'OAI-SearchBot', // ChatGPT search
  'ChatGPT-User', // ChatGPT fetching a page for a user
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Applebot',
  'DuckAssistBot',
];
const AI_TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot'];

// Same private/functional routes as the wildcard group - a bot that matches
// a named group ignores the wildcard one, so the list has to be repeated.
const PRIVATE_PATHS = ['/account', '/moderation', '/auth/', '/api/', '/sign-in'];

export default function robots() {
  return {
    rules: [
      ...[...AI_ANSWER_BOTS, ...AI_TRAINING_BOTS].map((userAgent) => ({
        userAgent,
        allow: '/',
        disallow: PRIVATE_PATHS,
      })),
      {
        userAgent: '*',
        allow: '/',
        // Private or functional routes with nothing to index. /account and
        // /moderation are signed-in only, /auth/ is the OAuth callback, and
        // /api/ is machine endpoints - a crawler fetching any of these
        // costs a request and gains nothing.
        disallow: PRIVATE_PATHS,
      },
    ],
    // Without this line a crawler has to guess where the sitemap is.
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}/news-sitemap.xml`],
    host: SITE_URL,
  };
}
