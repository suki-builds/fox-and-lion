import { NextResponse } from 'next/server';
import { createPitchSubmission } from '../../../lib/formsSupabase';
import { checkFields } from '../../../lib/security/input';
import { guardForm } from '../../../lib/security/request';

const RULES = {
  firstName: { max: 80, name: true },
  lastName: { max: 80, name: true },
  email: { max: 254, email: true },
  bio: { max: 1000 },
  pitch: { max: 1000 },
};

export async function POST(request) {
  const refused = await guardForm(request, 'pitch');
  if (refused) return refused;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const { values, error } = checkFields(body, RULES);
  if (error) return NextResponse.json({ error }, { status: 400 });

  try {
    await createPitchSubmission(values);
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Logged server-side for diagnosis; the client only ever sees a
    // generic message (see SubmissionPortalForm's error copy) - no
    // internal error detail or stack gets sent to the submitter.
    console.error('Pitch submission failed:', err);
    return NextResponse.json({ error: 'Failed to submit pitch.' }, { status: 502 });
  }
}
