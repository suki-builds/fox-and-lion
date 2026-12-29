import { NextResponse } from 'next/server';
import { getAllJobs } from '../../../lib/ats';

// Every open role, fetched by the Careers page only when someone filters or asks
// for more than the first 30. Cached like the page itself.
export const revalidate = 3600;
// Next 15 stopped caching fetches unless asked. This keeps the earlier behaviour.
export const fetchCache = 'default-cache';

export async function GET() {
  return NextResponse.json(await getAllJobs());
}
