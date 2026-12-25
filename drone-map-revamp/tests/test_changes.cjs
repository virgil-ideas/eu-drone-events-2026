'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const changes = require('../changes.js');
const locale = require('../locale.js');
const history = require('../../drone-map/scripts/history.js');

const record = (id, extra = {}) => ({id, title: id, startDate: '2026-12-01', countries: 'Romania', recordClass: 'event', status: 'Reported',
  sources: ['S1'], reviewedOn: '2026-12-01', provenance: 'x', ...extra});
const state = (...records) => history.records(records);

test('an update lists what readers would call a change and skips the bookkeeping', () => {
  const before = state(record('A'), record('B'), record('C'), record('D'));
  const after = state(record('A', {reviewedOn: '2026-12-02', provenance: 'y'}), record('B', {status: 'Confirmed', sources: ['S2', 'S1']}),
    record('C', {recordClass: 'excluded', exclusionReason: 'A bird'}), record('D'), record('E'), record('F', {recordClass: 'excluded'}));
  assert.deepEqual(history.compare(before, after), {added: ['E'], changed: {B: ['status', 'sources']}, withdrawn: ['C']});
  assert.deepEqual(history.compare(state(record('A', {sources: ['S1', 'S2']})), state(record('A', {sources: ['S2', 'S1']}))).changed, {}, 'the order of sources is no change');
  assert.deepEqual(history.compare(after, before).added, ['C'], 'a record that returns is announced again');
});

test('a new column in the database is not news about every record', () => {
  const before = state(record('A'), record('B')), after = state(record('A', {casualties: true}), record('B'));
  assert.deepEqual(history.compare(before, after).changed, {});
  assert.deepEqual(history.compare(after, state(record('A', {casualties: true}), record('B', {casualties: true}))).changed, {B: ['impact']});
});

test('days follow Romanian time and updates without news are left out', () => {
  const updates = history.updatesFrom([{at: '2026-12-01T10:00:00Z', records: state(record('A'))},
    {at: '2026-12-01T23:30:00Z', records: state(record('A'), record('B'))},
    {at: '2026-12-02T08:00:00Z', records: state(record('A', {reviewedOn: '2026-12-02'}), record('B'))}]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].day, '2026-12-02');
});

const updates = [
  {at: '2026-12-03T18:00:00.000Z', day: '2026-12-03', added: [], changed: {B: ['sources'], A: ['status']}, withdrawn: []},
  {at: '2026-12-03T08:00:00.000Z', day: '2026-12-03', added: ['B'], changed: {A: ['sources']}, withdrawn: []},
  {at: '2026-12-02T08:00:00.000Z', day: '2026-12-02', added: ['C'], changed: {A: ['impact']}, withdrawn: ['D']}
];

test('one row per record and day, and one count per record', () => {
  assert.deepEqual(changes.byDay(updates).map(({day, rows}) => [day, rows.map(row => `${row.kind} ${row.id} ${row.aspects}`)]), [
    ['2026-12-03', ['new B sources', 'changed A status,sources']],
    ['2026-12-02', ['withdrawn D ', 'new C ', 'changed A impact']]
  ]);
  assert.deepEqual(changes.count(updates), {added: 2, changed: 1, withdrawn: 1});
  assert.deepEqual(changes.count(updates, '2026-12-03T08:00:00.000Z'), {added: 0, changed: 2, withdrawn: 0});
  assert.deepEqual(changes.count(updates, updates[0].at), {added: 0, changed: 0, withdrawn: 0});
  assert.deepEqual(changes.ofRecord(updates, 'A'), {added: null, changed: [{day: '2026-12-03', aspects: ['status', 'sources']}, {day: '2026-12-02', aspects: ['impact']}]});
  assert.equal(changes.ofRecord(updates, 'B').added, '2026-12-03');
  assert.equal(changes.valid({schemaVersion: 1, updates: []}), false);
  assert.equal(changes.valid(null), false);
});

test('"since your last visit" survives a reload and moves on with the next visit', () => {
  const HOUR = 3600000, first = changes.visit(null, 'u1', 1000);
  assert.equal(first.after, '', 'a first visit has nothing to compare with');
  const second = changes.visit(first.store, 'u2', 1000 + 30 * HOUR);
  assert.equal(second.after, 'u1');
  assert.equal(changes.visit(second.store, 'u2', 1000 + 31 * HOUR).after, 'u1', 'a reload keeps the note');
  assert.equal(changes.visit(second.store, 'u2', 1000 + 60 * HOUR).after, 'u2');
  for (const broken of ['', 'nonsense', '{}', '[]', '{"seen":1}']) assert.equal(changes.visit(broken, 'u1', 5).after, '');
});

test('the latest withdrawal or reinstatement wins within and across days', () => {
  const row = (day, time, added = [], withdrawn = [], changed = {}) => ({day, at: `${day}T${time}:00.000Z`, added, withdrawn, changed});
  const list = [row('2027-01-02', '20:00', [], [], {A: ['sources']}), row('2027-01-02', '12:00', ['A']),
    row('2027-01-02', '08:00', [], ['A']), row('2027-01-01', '08:00', [], ['A', 'B']),
    row('2026-12-31', '08:00', ['A', 'B'])];
  assert.equal(changes.byDay(list)[0].rows[0].kind, 'new');
  assert.equal(changes.byDay(list)[0].rows[0].at, list[0].at);
  assert.deepEqual(changes.count(list), {added: 1, changed: 0, withdrawn: 1});
  assert.equal(changes.ofRecord(list, 'A').added, '2027-01-02');
});

test('feeds are complete in every language, escape what they quote and announce each record once', () => {
  const site = history.readSite();
  const [first, second] = [...site.records.keys()].filter(id => !site.excluded.has(id)).slice(-2), withdrawn = [...site.excluded][0];
  const list = [{at: '2026-12-24T08:00:00.000Z', day: '2026-12-24', added: [first], changed: {[second]: ['status', 'sources']}, withdrawn: [withdrawn]},
    {at: '2026-12-20T08:00:00.000Z', day: '2026-12-20', added: [withdrawn, second], changed: {}, withdrawn: []}];
  site.copy.en[first] = {headline: 'Fire & <smoke> "near" Sulina', description: 'A\u0007 B'};
  for (const code of Object.keys(locale.LANGUAGES)) {
    const text = history.feed({code, scope: 'all', updates: list, site});
    assert.equal(text.match(/<entry>/g).length, 4, `${code}: two new, one changed, one withdrawn`);
    assert.ok(!/\{\w+\}|undefined|\[object/.test(text), code);
    assert.ok(text.includes(`xml:lang="${code}"`));
    const ids = [...text.matchAll(/<id>(.*?)<\/id>/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, code);
  }
  const english = history.feed({code: 'en', scope: 'all', updates: list, site});
  const summary = (id, day) => english.split('<entry>').find(entry => entry.includes(`record/${id}${day ? `/${day}` : ''}<`)).match(/<summary>([^]*?)<\/summary>/)[1];
  assert.ok(summary(second).startsWith('Updated: 24 December 2026\n\n'), 'an old entry shows today\u2019s text and says since when');
  assert.ok(!summary(second, '2026-12-24').startsWith('Updated: '));
  assert.ok(!summary(first).startsWith('Updated: '));
  assert.ok(english.includes('Fire &amp; &lt;smoke&gt; &quot;near&quot; Sulina'));
  assert.ok(!english.includes('\u0007'));
  const [country] = site.records.get(first).countries.replace(/\([^()]*\)/g, '').split(';').map(name => name.trim());
  assert.ok(history.feed({code: 'en', scope: country, updates: list, site}).includes(`record/${first}<`));
});

test('feeds give reinstatements unique IDs, update timestamps and announce only the latest withdrawal', () => {
  const site = history.readSite();
  const active = [...site.records.keys()].find(id => !site.excluded.has(id));
  const withdrawn = [...site.excluded][0];
  const row = (day, added = [], removed = [], changed = {}) => ({day, at: `${day}T08:00:00.000Z`, added, withdrawn: removed, changed});
  const updates = [row('2027-01-03', [], [], {[active]: ['status']}), row('2027-01-02', [active], [withdrawn]),
    row('2027-01-01', [], [active]), row('2026-12-31', [withdrawn], []), row('2026-12-30', [], [withdrawn]),
    row('2026-12-29', [active, withdrawn])];
  const entries = history.feed({code: 'en', scope: 'all', updates, site}).split('<entry>').slice(1);
  const ids = entries.map(entry => entry.match(/<id>(.*?)<\/id>/)[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(entries.filter(entry => entry.includes(`record/${withdrawn}/`)).length, 1);
  const initial = entries.find(entry => entry.includes(`record/${active}<`));
  assert.match(initial, /<published>2026-12-29T08:00:00\.000Z<\/published>/);
  assert.match(initial, /<updated>2027-01-03T08:00:00\.000Z<\/updated>/);
  assert.ok(ids.includes(`tag:droneincidents.eu,2026:record/${active}/2027-01-02`));
});

test('every text the standalone pages ask for exists, and their files carry versions', () => {
  const context = {window: {}};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '../i18n/en.js'), 'utf8'), context);
  const strings = context.window.DRONE_I18N.en;
  for (const folder of ['updates', 'black-sea']) {
    const html = fs.readFileSync(path.join(__dirname, '..', folder, 'index.html'), 'utf8');
    const script = fs.readdirSync(path.join(__dirname, '..', folder)).filter(name => name.endsWith('.js')).map(name => fs.readFileSync(path.join(__dirname, '..', folder, name), 'utf8')).join('\n');
    const keys = [...html.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g), ...script.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]);
    assert.ok(keys.length > 8);
    for (const key of keys) assert.ok(key in strings, `${folder}: ${key}`);
    const links = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)[^"]*)"/g)].map(match => match[1]).filter(link => !link.startsWith('http'));
    for (const link of links) {
      assert.match(link, /\?v=[0-9a-f]{16}$/, link);
      assert.ok(fs.existsSync(path.join(__dirname, '..', folder, link.split('?')[0])), link);
    }
  }
  for (const aspect of Object.keys(history.ASPECTS)) assert.ok(`updates.field.${aspect}` in strings, aspect);
  for (const kind of ['new', 'changed', 'withdrawn']) assert.ok(`updates.${kind}` in strings);
});

test('French, Italian and Portuguese dates and counts follow their own rules', () => {
  const texts = {en: {a: 'from {d}', n: {one: '{n} registo', other: '{n} registos'}}, it: {a: 'dal {d}, al {d}'}};
  const page = code => locale.create({...texts, [code]: {...texts.en, ...texts[code]}}, code);
  assert.equal(page('fr').long('2026-01-01'), '1er janvier 2026');
  assert.equal(page('fr').long('2026-01-11'), '11 janvier 2026');
  assert.equal(page('it').t('a', {d: '8 dicembre'}), 'dall’8 dicembre, all’8 dicembre');
  assert.equal(page('it').t('a', {d: '18 dicembre'}), 'dal 18 dicembre, al 18 dicembre');
  assert.equal(page('pt').t('n', {n: 0}), '0 registos');
  assert.equal(page('pt').country('Romania'), 'Roménia');
  assert.equal(page('ga').country('Romania'), 'An Rómáin');
  assert.equal(page('en').t('missing.key'), 'missing.key');
});
