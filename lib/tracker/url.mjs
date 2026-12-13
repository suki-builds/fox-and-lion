// One canonical form per article URL, so the same story seen twice (a
// tracking parameter, a trailing slash, a #fragment) is one row, not two.

const TRACKING_PARAM = /^(utm_|mc_|fbclid$|gclid$|igshid$|ref$|ref_src$|cmpid$|cid$|oc$|ocid$)/i;

export function normaliseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.protocol = 'https:';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}
