import { createHash, randomBytes } from 'crypto';

// Approval links. The email holds a random token; the database holds only its
// hash. Opening the link shows a confirmation page, and only a button press
// there uses the token, so an email scanner that opens links does nothing.
// Each link works once and lasts seven days.

export const TOKEN_LIFETIME_DAYS = 7;

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

// One approve and one reject link for each item. items: [{ type, id }].
// Returns the rows to store and the plain tokens to put in the email.
export function issueApprovals(items, now = new Date()) {
  const expires = new Date(now.getTime() + TOKEN_LIFETIME_DAYS * 86_400_000).toISOString();
  const rows = [];
  const links = new Map(); // `${type}:${id}` -> { approve, reject }
  for (const item of items) {
    const pair = {};
    for (const action of ['approve', 'reject']) {
      const token = newToken();
      rows.push({ token_hash: hashToken(token), action, target_type: item.type, target_id: item.id, expires_at: expires });
      pair[action] = token;
    }
    links.set(`${item.type}:${item.id}`, pair);
  }
  return { rows, links };
}

const PLAIN = {
  'company:approve': 'Approve the company page',
  'company:reject': 'Reject the company',
  'event:approve': 'Release this event for publication',
  'event:reject': 'Hide this event',
  'article:approve': 'Publish this article',
  'article:reject': 'Reject this article',
};
export const describeAction = (row) => PLAIN[`${row.target_type}:${row.action}`] || 'Apply this decision';

// Carries out a used token's decision. store: lib/tracker/store.mjs.
// Decisions are locked so the pipeline cannot overwrite them later.
export async function applyApproval(store, row, now = new Date()) {
  const approve = row.action === 'approve';
  switch (row.target_type) {
    case 'company':
      await store.setCompanyStatus(row.target_id, approve ? 'approved' : 'rejected');
      return approve ? 'Company approved. Its page appears within the hour.' : 'Company rejected.';
    case 'event':
      if (approve) await store.releaseEvent(row.target_id);
      else await store.hideEvent(row.target_id);
      return approve ? 'Event released. Its article, if eligible, publishes on the next run.' : 'Event hidden. It will not be published.';
    case 'article':
      if (approve) await store.publishArticleNow(row.target_id, now);
      else await store.rejectArticle(row.target_id);
      return approve ? 'Article published.' : 'Article rejected. It will not be published.';
    default:
      throw new Error(`unsupported approval target: ${row.target_type}`);
  }
}
