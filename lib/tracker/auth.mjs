import { timingSafeEqual } from 'crypto';

// True when the request carries `Authorization: Bearer <TRACKER_CRON_SECRET>`.
export function authorised(request) {
  const secret = process.env.TRACKER_CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
