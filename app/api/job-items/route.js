import { NextResponse } from 'next/server';
import { getAllJobs } from '../../../lib/ats';

// Every open role, fetched by the Careers page only when someone filters or asks
// for more than the first 30. Cached like the page itself.
export const revalidate = 3600;

export async function GET() {
  return NextResponse.json(await getAllJobs());
}
