// Checks on everything the public can type into the site. The same script
// patterns are enforced in the database by
// supabase/migrations/0039_security_hardening.sql, so keep the two in step.

// HTML tags, script URLs, event handlers and the calls attack strings use.
const SCRIPT = /<\/?[a-z!?]|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|\bon(error|load|click|mouseover|focus|toggle|begin)\s*=|document\.(cookie|domain|location|write)|\b(alert|eval|prompt|confirm)\(|String\.fromCharCode/i;

export const SCRIPT_MESSAGE = 'Code and HTML aren’t allowed. Please remove it and try again.';

export function looksLikeScript(value) {
  return SCRIPT.test(String(value ?? '').normalize('NFKC'));
}

// Names have no use for markup characters at all.
export function isSafeName(value) {
  return !looksLikeScript(value) && !/[<>{}=;`\\]|script/i.test(String(value ?? '').normalize('NFKC'));
}

// Addresses used by the 26 December 2026 security test. Permanently refused.
const BANNED_EMAILS = new Set([
  'probe@foxandlion.pub',
  'probe@example.com',
  'probe937045@example.org',
  'probe939422@example.com',
]);

export function isBannedEmail(value) {
  return BANNED_EMAILS.has(String(value ?? '').trim().toLowerCase());
}

const EMAIL = /^[^@\s<>"'()]+@[^@\s<>"'()]+\.[^@\s<>"'()]+$/;

// Checks a form's fields. `rules` maps each field to { max, name, email,
// optional }. Returns { values } with trimmed strings, or { error }.
export function checkFields(body, rules) {
  const values = {};
  for (const [field, rule] of Object.entries(rules)) {
    const raw = body?.[field] ?? '';
    if (typeof raw !== 'string') return { error: 'Invalid request.' };
    const value = raw.replace(/\u0000/g, '').trim();
    if (!value) {
      if (rule.optional) {
        values[field] = '';
        continue;
      }
      return { error: `Missing required field(s): ${field}.` };
    }
    if (value.length > rule.max) return { error: `${field} exceeds ${rule.max} characters.` };
    if (rule.name ? !isSafeName(value) : looksLikeScript(value)) return { error: SCRIPT_MESSAGE };
    if (rule.email) {
      if (!EMAIL.test(value)) return { error: 'Please enter a valid email address.' };
      if (isBannedEmail(value)) return { error: 'This address can’t be used on this site.' };
    }
    values[field] = value;
  }
  return { values };
}
