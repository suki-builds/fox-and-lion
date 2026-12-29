import { NextResponse } from 'next/server';
import { createContactMessage } from '../../../lib/formsSupabase';
import { checkFields } from '../../../lib/security/input';
import { guardForm } from '../../../lib/security/request';

const RULES = {
  firstName: { max: 80, name: true },
  lastName: { max: 80, name: true },
  email: { max: 254, email: true },
  organisation: { max: 160 },
  message: { max: 1000 },
};

export async function POST(request) {
  const refused = await guardForm(request, 'contact');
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
    await createContactMessage(values);
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Logged server-side for diagnosis; the client only ever sees a
    // generic message (see ContactForm's error copy) - no internal error
    // detail or stack gets sent to the submitter.
    console.error('Contact message submission failed:', err);
    return NextResponse.json({ error: 'Failed to submit message.' }, { status: 502 });
  }
}
