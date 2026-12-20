import test from 'node:test';
import assert from 'node:assert/strict';
import { createCsvParser } from '../../lib/tracker/csv.mjs';
import { fetchList, runSanctions, countryCode, LISTS } from '../../lib/tracker/sanctions.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

function parse(text, delimiter = ',', chunk = 7) {
  const rows = [];
  const p = createCsvParser({ delimiter, onRow: (r) => rows.push(r) });
  for (let i = 0; i < text.length; i += chunk) p.write(text.slice(i, i + chunk)); // tiny chunks: splits land everywhere
  p.end();
  return rows;
}

test('csv parser: quotes, doubled quotes, embedded newlines, CRLF, empty fields, no trailing newline', () => {
  assert.deepEqual(parse('a,b,c\r\n1,"x, y",""\r\n"he said ""hi""","line1\nline2",z'), [
    ['a', 'b', 'c'], ['1', 'x, y', ''], ['he said "hi"', 'line1\nline2', 'z'],
  ]);
  assert.deepEqual(parse('a;b;;d\n', ';'), [['a', 'b', '', 'd']]);
  assert.deepEqual(parse('x\n\ny\n'), [['x'], ['y']]);        // blank lines are skipped
  assert.deepEqual(parse('"a"\n"b"'), [['a'], ['b']]);
});

const respond = (text) => async () => new Response(text, { status: 200 });

test('UK list: skips the title line, keeps only entities, collects names, aliases and countries', async () => {
  const csv = [
    'Report Date: 11-Dec-2026',
    'Last Updated,Unique ID,Name 6,Name 1,Name type,Name non-latin script,Designation Type,Address Country',
    '04/08/2026,RUS1,PJSC Rosneft Oil Company,,Primary Name,,Entity,Russia',
    '04/08/2026,RUS1,Rosneft,,Alias,Роснефть,Entity,',
    '04/08/2026,P1,,John,Primary Name,,Individual,Russia',
    '04/08/2026,SH1,Some Tanker,,Primary Name,,Ship,',
  ].join('\n');
  const rows = await fetchList('uk', { fetchImpl: respond(csv) });
  const keys = rows.map((r) => r.name_key).sort();
  assert.deepEqual(keys, ['pjsc rosneft oil', 'rosneft', 'роснефть'].sort());
  assert.ok(rows.every((r) => r.countries.join() === 'RU'));
  assert.ok(rows.every((r) => r.list_name === 'uk'));
});

test('EU list: semicolons, BOM, people skipped, no header row leaked, countries by entity', async () => {
  const csv = '\uFEFFfileGenerationDate;Entity_LogicalId;Entity_SubjectType_ClassificationCode;NameAlias_WholeName;Address_CountryIso2Code\n' +
    '10/12/2026;1;enterprise;Rostec State Corporation;RU\n10/12/2026;1;enterprise;Rostekh;\n10/12/2026;2;person;Some Person;RU\n';
  const rows = await fetchList('eu', { fetchImpl: respond(csv) });
  assert.deepEqual(rows.map((r) => r.name_key).sort(), ['rostec state', 'rostekh']);
  assert.deepEqual(rows[0].countries, ['RU']);
});

test('US list splits into OFAC (Treasury entities) and BIS Entity List, reading countries from addresses', async () => {
  const csv = 'source,type,name,addresses,alt_names\n' +
    '"Specially Designated Nationals (SDN) - Treasury Department",Entity,ALMAZ ANTEY,"Moscow, 125190, RU; Berlin, DE",AA CONCERN; ALMAZ-ANTEY\n' +
    '"Specially Designated Nationals (SDN) - Treasury Department",Individual,Some Person,"Moscow, RU",\n' +
    '"Entity List (EL) - Bureau of Industry and Security",,"Acme Photonics Co., Ltd.","Shenzhen, CN",\n' +
    '"Denied Persons List (DPL) - Bureau of Industry and Security",,Denied Co,"X, DK",\n';
  const ofac = await fetchList('ofac', { fetchImpl: respond(csv) });
  assert.deepEqual(ofac.map((r) => r.name_key).sort(), ['aa concern', 'almaz antey']);
  assert.deepEqual(ofac[0].countries.sort(), ['DE', 'RU']);
  const bis = await fetchList('bis', { fetchImpl: respond(csv) });
  assert.deepEqual(bis.map((r) => r.name_key), ['acme photonics']);
});

test('countryCode maps English names and common variants', () => {
  assert.equal(countryCode('Russia'), 'RU');
  assert.equal(countryCode('Iran (Islamic Republic of)'), 'IR');
  assert.equal(countryCode('Germany'), 'DE');
  assert.equal(countryCode(''), null);
  assert.equal(countryCode('Atlantis'), null);
});

function fakeStore(states = {}) {
  const log = { replaced: [], saved: [], sweeps: 0 };
  return {
    log,
    async getSanctionsStates() { return states; },
    async replaceSanctions(name, rows) { log.replaced.push([name, rows.length]); },
    async saveSanctionsState(name, s) { log.saved.push([name, s.ok, s.error || s.count]); },
    async sweepSanctions() { log.sweeps += 1; return { flagged: 2, unflagged: 0 }; },
  };
}
const bigCsv = (n) => 'Unique ID,Name 6,Designation Type,Address Country\n' + Array.from({ length: n }, (_, i) => `U${i},Company Number ${i} Holdings Limited,Entity,Russia`).join('\n');

test('runSanctions refreshes the most overdue list, then sweeps companies', async () => {
  const hours = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  const store = fakeStore({ uk: { last_refreshed_at: hours(30) }, eu: { last_refreshed_at: hours(50) }, ofac: { last_refreshed_at: hours(1) }, bis: { last_refreshed_at: hours(2) } });
  const out = await runSanctions({ store, now: NOW, fetchImpl: respond(bigCsv(600)) });
  // eu is the oldest, but the fake download is UK-shaped, so the parse finds no EU entries and nothing is replaced
  assert.equal(out.failed, 'eu');
  assert.deepEqual(store.log.replaced, []);
  assert.equal(store.log.saved[0][1], false);
});

test('runSanctions replaces a list, and sweeps; does nothing when all lists are fresh', async () => {
  const store = fakeStore({ ofac: { last_refreshed_at: NOW.toISOString() }, bis: { last_refreshed_at: NOW.toISOString() }, eu: { last_refreshed_at: NOW.toISOString() } });
  const out = await runSanctions({ store, now: NOW, fetchImpl: respond(bigCsv(600)) });
  assert.equal(out.refreshed, 'uk'); assert.equal(out.entries, 600); assert.equal(out.flagged, 2);
  assert.deepEqual(store.log.replaced, [['uk', 600]]);
  assert.equal(store.log.sweeps, 1);
  const fresh = fakeStore(Object.fromEntries(Object.keys(LISTS).map((k) => [k, { last_refreshed_at: NOW.toISOString() }])));
  assert.equal((await runSanctions({ store: fresh, now: NOW, fetchImpl: respond('') })).refreshed, null);
});

test('a broken or shrunken download never replaces a good list', async () => {
  const only = { eu: { last_refreshed_at: NOW.toISOString() }, ofac: { last_refreshed_at: NOW.toISOString() }, bis: { last_refreshed_at: NOW.toISOString() } };
  const tiny = fakeStore({ ...only });
  const a = await runSanctions({ store: tiny, now: NOW, fetchImpl: respond(bigCsv(20)) });
  assert.match(a.error, /only 20 entries/); assert.deepEqual(tiny.log.replaced, []);
  const shrunk = fakeStore({ ...only, uk: { last_refreshed_at: null, entry_count: 5000 } });
  const b = await runSanctions({ store: shrunk, now: NOW, fetchImpl: respond(bigCsv(600)) });
  assert.match(b.error, /shrank/); assert.deepEqual(shrunk.log.replaced, []);
  const down = fakeStore({ ...only });
  const c = await runSanctions({ store: down, now: NOW, fetchImpl: async () => new Response('no', { status: 503 }) });
  assert.match(c.error, /HTTP 503/); assert.equal(down.log.saved[0][1], false);
});

test('a network failure names its cause and is retried once; a list can be forced', async () => {
  let calls = 0;
  const flaky = async () => { calls++; if (calls === 1) { const e = new TypeError('fetch failed'); e.cause = { code: 'ECONNRESET' }; throw e; } return new Response(bigCsv(600)); };
  const store = fakeStore({});
  const out = await runSanctions({ store, now: NOW, fetchImpl: flaky, options: { only: 'uk' } });
  assert.equal(out.refreshed, 'uk'); assert.equal(calls, 2);

  const dead = async () => { const e = new TypeError('fetch failed'); e.cause = { code: 'ENOTFOUND' }; throw e; };
  const failing = await runSanctions({ store: fakeStore({}), now: NOW, fetchImpl: dead, options: { only: 'eu' } });
  assert.equal(failing.failed, 'eu'); assert.match(failing.error, /fetch failed \(ENOTFOUND\)/);

  // forcing one list refreshes it even when it was refreshed a minute ago
  const recent = fakeStore({ uk: { last_refreshed_at: NOW.toISOString() }, eu: { last_refreshed_at: NOW.toISOString() }, ofac: { last_refreshed_at: NOW.toISOString() }, bis: { last_refreshed_at: NOW.toISOString() } });
  const forced = await runSanctions({ store: recent, now: NOW, fetchImpl: async () => new Response(bigCsv(600)), options: { only: 'uk' } });
  assert.equal(forced.refreshed, 'uk');
});
