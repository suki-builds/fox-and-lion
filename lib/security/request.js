import { createHmac } from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '../supabase/admin';

// Only a keyed hash of the visitor's address is ever stored.
export function clientKey(request) {
  const ip =
    request.headers.get('x-real-ip')
    || request.headers.get('x-forwarded-for')?.split(',')[0].trim()
    || 'unknown';
  return createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .update(ip)
    .digest('hex');
}

// True when another website's page is posting to us from a visitor's browser.
function isCrossSite(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== request.headers.get('host');
  } catch {
    return true;
  }
}

// Counts this call against `key`. If the counter can't be reached (for
// instance before migration 0039 has been run) the request is let through,
// so a fault here never takes the forms offline.
async function withinLimit(key, max, windowSeconds) {
  try {
    const { data, error } = await createAdminClient().rpc('check_rate_limit', {
      p_key: key,
      p_max: max,
      p_window_seconds: windowSeconds,
    });
    if (error) throw error;
    return data !== false;
  } catch (err) {
    console.error('Rate limit unavailable:', err?.message || err);
    return true;
  }
}

// Gate for the public forms. Returns an error response, or null to carry on.
// Each form allows 5 sends per visitor per 10 minutes, and 60 an hour from
// everyone together, so switching addresses doesn't get round it.
export async function guardForm(request, form, maxBytes = 20_000) {
  if (isCrossSite(request)) {
    return NextResponse.json({ error: 'Request not allowed.' }, { status: 403 });
  }
  if (Number(request.headers.get('content-length') || 0) > maxBytes) {
    return NextResponse.json({ error: 'That submission is too large.' }, { status: 413 });
  }
  const allowed =
    (await withinLimit(`${form}:${clientKey(request)}`, 5, 600))
    && (await withinLimit(`${form}:all`, 60, 3600));
  if (!allowed) {
    return NextResponse.json(
      { error: 'Too many submissions. Please try again later.' },
      { status: 429 }
    );
  }
  return null;
}
