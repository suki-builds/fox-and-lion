import { createAdminClient } from '../../../../lib/supabase/admin';
import { describeAction, hashToken } from '../../../../lib/tracker/approvals.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// The page an approval link in the tracker email opens. It only shows what
// the link would do; the decision happens when the button is pressed (a POST
// to /api/tracker/approve), so mail scanners that open links change nothing.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Tracker decision', robots: { index: false, follow: false } };

const MESSAGES = {
  used: 'This link has already been used or has expired.',
  invalid: 'This link is not valid.',
  error: 'Something went wrong. Nothing was changed; try the link again.',
};

export default async function ApprovePage(props) {
  const searchParams = await props.searchParams;
  if (searchParams.result) {
    return (
      <div className="container page">
        <h1>Tracker decision</h1>
        <p>{searchParams.result === 'done' ? String(searchParams.message || 'Done.').slice(0, 200) : MESSAGES[searchParams.result] || MESSAGES.invalid}</p>
      </div>
    );
  }

  const token = String(searchParams.t || '');
  let row = null;
  let target = null;
  if (token.length >= 20 && token.length <= 100) {
    try {
      const store = createStore(createAdminClient());
      row = await store.findApproval(hashToken(token));
      if (row) target = await store.describeTarget(row.target_type, row.target_id);
    } catch (error) {
      console.error('tracker approve page failed:', error?.message || error);
    }
  }

  const live = row && !row.used_at && new Date(row.expires_at) > new Date();
  if (!live || !target) {
    return (
      <div className="container page">
        <h1>Tracker decision</h1>
        <p>{MESSAGES.used}</p>
      </div>
    );
  }

  return (
    <div className="container page">
      <h1>Tracker decision</h1>
      <p><strong>{target.title}</strong>{target.detail ? ` (${target.detail})` : ''}</p>
      <p>Current state: {target.state}</p>
      <form method="post" action="/api/tracker/approve">
        <input type="hidden" name="t" value={token} />
        <button type="submit" className="submission-form__submit">{describeAction(row)}</button>
      </form>
    </div>
  );
}
