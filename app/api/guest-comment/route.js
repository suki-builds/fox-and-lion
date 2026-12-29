import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../lib/supabase/admin';
import {
  BODY_MAX,
  checkGuestEmail,
  checkGuestName,
  flagReasons,
} from '../../../lib/guestCommentFilters';
import { SCRIPT_MESSAGE, looksLikeScript } from '../../../lib/security/input';
import { clientKey } from '../../../lib/security/request';

// Posts a comment for a visitor who isn't signed in. Clean comments appear
// straight away; anything the filters flag is held until a moderator
// approves it on /moderation. See supabase/migrations/0026_guest_comments.sql.
//
// Guests must give an email. It's never shown on the site - it's stored
// alongside the comment for moderators only (news_comment_guest_meta) - and
// it isn't verified, so it's a way to reach a commenter, not proof of who
// they are.
//
// Bots are turned away before the database is touched:
//   - `website` is a honeypot field, hidden from people but filled in by
//     form-filling bots;
//   - `elapsedMs` is how long the form was open, and nobody reads an
//     article and writes a comment in under three seconds.
// Both answer "held" as if the comment went through, so a bot learns
// nothing from the response.
const MIN_ELAPSED_MS = 3000;
const POST_TYPES = ['news', 'analysis'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Past this many guest comments site-wide in ten minutes, new ones are held
// for review: the per-visitor limit alone can be dodged by switching address.
const SITE_WIDE_LIMIT = 15;
const POST_UID = /^[a-z0-9._-]{1,200}$/i;

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (body?.website || !(Number(body?.elapsedMs) >= MIN_ELAPSED_MS)) {
    return NextResponse.json({ status: 'held' });
  }

  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim();
  const text = String(body.body || '').trim();
  const postUid = String(body.postUid || '');
  const postType = String(body.postType || '');
  const parentId = body.parentId ? String(body.parentId) : null;

  if (!POST_UID.test(postUid) || !POST_TYPES.includes(postType) || (parentId && !UUID.test(parentId))) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (!text || text.length > BODY_MAX) {
    return NextResponse.json(
      { error: `Comments must be between 1 and ${BODY_MAX} characters.` },
      { status: 400 }
    );
  }
  const nameError = checkGuestName(name) || checkGuestEmail(email);
  if (nameError) {
    return NextResponse.json({ error: nameError }, { status: 400 });
  }

  if (looksLikeScript(text)) {
    return NextResponse.json({ error: SCRIPT_MESSAGE }, { status: 400 });
  }

  const reasons = flagReasons(text);

  try {
    const supabase = createAdminClient();
    const { count } = await supabase
      .from('news_comment_guest_meta')
      .select('comment_id', { count: 'exact', head: true })
      .gte('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString());
    if (count >= SITE_WIDE_LIMIT) reasons.push('volume');

    const { data, error } = await supabase.rpc('insert_guest_comment', {
      p_post_uid: postUid,
      p_post_type: postType,
      p_parent_id: parentId,
      p_guest_name: name,
      p_guest_email: email,
      p_body: text,
      p_key_hash: clientKey(request),
      p_flag_reasons: reasons,
    });

    if (error) {
      if (/too quickly/.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 429 });
      }
      if (/threading is capped|does not exist/.test(error.message)) {
        return NextResponse.json({ error: 'You can’t reply to that comment.' }, { status: 400 });
      }
      throw error;
    }

    if (reasons.length > 0) {
      return NextResponse.json({ status: 'held' });
    }
    return NextResponse.json({ status: 'published', comment: data });
  } catch (err) {
    console.error('Guest comment failed:', err?.message || err);
    return NextResponse.json(
      { error: 'Your comment couldn’t be posted. Please try again.' },
      { status: 502 }
    );
  }
}
