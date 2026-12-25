'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const view = require('../view.js');
const replay = require('../replay-data.js');

test('search ignores case and accents in every alphabet the site uses', () => {
  const finds = (text, query) => view.matcher(query)(view.fold(text));
  for (const [text, query] of [['Galați', 'galati'], ['Galati', 'Galați'], ['Pyhäjärvi', 'pyhajarvi'], ['Purvėnai', 'PURVENAI'],
    ['Białystok', 'bialystok'], ['Constanța · Romania', 'constanta romania'], ['Ρουμανία', 'ρουμανια'], ['Αιγαίος', 'αιγαιοσ'],
    ['Straße', 'strasse'], ['Русе', 'русе'], ['N279\nU645', 'u645']]) assert.ok(finds(text, query), `${text} ← ${query}`);
  assert.ok(!finds('Galați', 'galati tulcea'), 'every word has to match');
  assert.ok(finds('anything', '  '), 'an empty query matches');
});

test('a preset is lit only while its dates and types are the ones on screen', () => {
  const presets = [{name: 'all', start: 0, end: 357}, {name: '30d', start: 328, end: 357}, {name: 'month', start: 328, end: 357},
    {name: 'maritime', start: 277, end: 351, only: 'maritime'}];
  const lit = (start, end, categories = [], last = '') => view.activePreset({start, end, categories}, presets, last);
  assert.equal(lit(0, 357), 'all');
  assert.equal(lit(0, 356), '');
  assert.equal(lit(277, 351, ['maritime']), 'maritime');
  assert.equal(lit(277, 351, []), '', 'the ship dates alone are not the ship preset');
  assert.equal(lit(277, 351, ['maritime', 'crash']), '');
  assert.equal(lit(328, 357, [], 'month'), 'month', 'the same days belong to the preset last clicked');
  assert.equal(lit(328, 357, [], 'all'), '30d');
});

test('typing a date applies it once it is whole and never rewrites the field midway', () => {
  const bounds = {start: '2026-01-01', end: '2026-12-24'}, interval = {start: '2026-01-01', end: '2026-12-24'};
  const typed = (edge, value, finished = false, from = interval) => view.typedInterval(edge, value, from, bounds, finished);
  for (const partial of ['', '0002-09-15', '0020-09-15', '0202-09-15']) assert.equal(typed('start', partial), null, partial);
  assert.deepEqual(typed('start', '2026-09-15'), {start: '2026-09-15', end: '2026-12-24'});
  // "10/1…" on the way to 10 November is before the start: wait, then honour what was meant.
  const autumn = {start: '2026-09-15', end: '2026-12-24'};
  assert.equal(typed('end', '2026-01-10', false, autumn), null);
  assert.deepEqual(typed('end', '2026-11-10', false, autumn), {start: '2026-09-15', end: '2026-11-10'});
  assert.deepEqual(typed('end', '2026-01-10', true, autumn), {start: '2026-01-10', end: '2026-01-10'});
  assert.deepEqual(typed('end', '2027-03-01', true), interval, 'past the cutoff means the cutoff');
  assert.equal(typed('start', '0002-09-15', true), null, 'an unfinished year restores the old date');
});

test('a ship record that names two countries still joins the escalation', () => {
  const ship = countries => ({id: 'N999', countries, recordType: 'reported_offshore_drone_strike', recordClass: 'event', startDate: '2026-12-23'});
  const ids = countries => replay.maritimeEscalation([ship(countries)], '2026-12-24').records.length;
  for (const countries of ['Romania', 'Romania; Bulgaria', 'Bulgaria (offshore EEZ); Romania (reported transit)', 'Romania (territorial waters)']) assert.equal(ids(countries), 1, countries);
  for (const countries of ['Finland (later maritime rescue; strike outside Finnish territorial waters)', 'Greece; Romania']) assert.equal(ids(countries), 0, countries);
});

test('corrections reach the browser with the page that explains them', () => {
  const context = {window: {}};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../events.js'), 'utf8'), context);
  const {events, excluded} = context.window.DRONE_DATA;
  const canonical = JSON.parse(fs.readFileSync(path.join(__dirname, '../../drone-map/data/events.json'), 'utf8')).filter(record => record.recordClass === 'excluded');
  assert.equal(excluded.length, canonical.length);
  for (const record of excluded) {
    assert.ok(!events.some(event => event.id === record.id), `${record.id} stays off the map`);
    assert.ok(record.exclusionReason.length > 20);
    assert.ok(fs.existsSync(path.join(__dirname, '..', record.page, 'index.html')), record.page);
  }
});

test('scripts avoid syntax that stops older phones from loading the site', () => {
  const root = path.join(__dirname, '..');
  const files = fs.readdirSync(root, {recursive: true}).map(String).filter(name => name.endsWith('.js') && !/^(vendor|tests|node_modules)/.test(name));
  assert.ok(files.length > 10);
  // Safari understands lookbehind only since 16.4; before that the whole file fails.
  for (const name of files) assert.ok(!/\(\?<[!=]/.test(fs.readFileSync(path.join(root, name), 'utf8')), name);
});
