// Saves the company profiles and short headlines gathered so far into the
// database. Run once, after migrations 0037 and 0038. It only fills empty
// values, so it is safe to run again.
//
//   node scripts/tracker-load-profiles.mjs
import fs from 'node:fs';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
    .filter((line) => /^\s*[A-Z]/.test(line) && line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')])
);
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

async function call(path, body) {
  const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? 'PATCH' : 'GET',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'content-type': 'application/json', prefer: 'return=representation' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
  return response.json();
}

// Changes one column of one row, only where it is still empty.
const fill = async (table, filter, column, value) =>
  value == null || value === '' ? 0 : (await call(`${table}?${filter}&${column}=is.null`, { [column]: value })).length;

// Fails here, before writing anything, if a migration has not been run.
await call('tracker_companies?select=logo_url,hq_city,hq_lat,hq_lng,product_category&limit=1');
await call('tracker_events?select=headline&limit=1');

const profiles = JSON.parse(fs.readFileSync('supabase/tracker-company-profiles.json', 'utf8'));
let companyValues = 0;
for (const [slug, profile] of Object.entries(profiles)) {
  for (const column of ['logo_url', 'hq_city', 'hq_lat', 'hq_lng', 'product_category']) {
    companyValues += await fill('tracker_companies', `slug=eq.${encodeURIComponent(slug)}`, column, profile[column]);
  }
}
const headlines = JSON.parse(fs.readFileSync('supabase/tracker-headlines.json', 'utf8'));
let headlineCount = 0;
for (const [id, headline] of Object.entries(headlines)) {
  headlineCount += await fill('tracker_events', `id=eq.${id}`, 'headline', headline);
}
console.log(`Filled ${companyValues} company values and ${headlineCount} headlines.`);
