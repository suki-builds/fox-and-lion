import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const load = (f) => import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(new URL('../lib/security/' + f, import.meta.url), 'utf8')));
const { looksLikeScript, isSafeName, isBannedEmail, checkFields } = await load('input.js');

export const BAD = ['<script>alert(document.domain)</script>', '<img src=x onerror=alert(1)>', '<SVG/onload=x>', 'javascript:alert(1)', '"><iframe src=//x>', 'x onmouseover=go()', 'eval(atob("a"))', '＜script＞', '</a>'];
export const GOOD = ['The air raid alert (second this week) worked.', 'Margins were < 5% and > 2%.', 'I love this <3', 'On Monday = a good day', 'See the document. Domain knowledge matters.', 'Great piece - what about Javascript-based tools?'];

test('script and HTML are refused', () => {
  for (const t of BAD) assert.equal(looksLikeScript(t), true, t);
});
test('ordinary writing is allowed', () => {
  for (const t of GOOD) assert.equal(looksLikeScript(t), false, t);
});
test('names', () => {
  for (const n of ['<script>', 'Script Kiddie', 'a{b}', 'x=1']) assert.equal(isSafeName(n), false, n);
  for (const n of ["O'Brien", 'Jean-Luc', '박소현', 'Smith (Jr.)']) assert.equal(isSafeName(n), true, n);
});
test('the probe addresses are banned', () => {
  assert.equal(isBannedEmail(' Probe@FoxandLion.pub '), true);
  assert.match(checkFields({ e: 'probe@example.com' }, { e: { max: 254, email: true } }).error, /can’t be used/);
  assert.equal(checkFields({ a: 5 }, { a: { max: 9 } }).error, 'Invalid request.');
});
