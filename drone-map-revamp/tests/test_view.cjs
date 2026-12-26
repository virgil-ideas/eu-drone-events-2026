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
  for (const impossible of ['2026-02-29', '2026-02-31', '2026-04-31']) assert.equal(typed('start', impossible, true), null, impossible);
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

const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const section = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} … ${to}`); return app.slice(a, b); };
const {events, cutoff} = (() => {
  const context = {window: {}};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../events.js'), 'utf8'), context);
  return context.window.DRONE_DATA;
})();
const stats = require('../stats.js');
const START = '2026-01-01';
const countriesOf = event => event.countries.replace(/\([^()]*\)/g, '').split(';').map(c => c.trim()).filter(Boolean);
// The filters themselves, taken from app.js.
const site = (() => {
  const ships = new Set(replay.maritimeEscalation(events, cutoff).records.map(event => event.id));
  const context = {events, searchQuery: '', selectedCountries: new Set(), selectedCategories: new Set(), selectedFacets: new Set(),
    isMaritimeVessel: event => replay.isMaritimeVessel ? replay.isMaritimeVessel(event) : ships.has(event.id),
    matchesSearch: () => true, allCountriesOf: countriesOf, t: key => key, hasCasualties: event => event.casualties === true, window: {DRONE_STATS: stats}};
  vm.createContext(context);
  vm.runInContext(section('  function matchesCategoryGroup', '  function matchesSearch') + section('  const matchesCountries', '  function intervalEvents')
    + section('  const CATEGORY_GROUPS', '  const groupColor') + 'this.FACETS=FACETS;this.CATEGORY_GROUPS=CATEGORY_GROUPS;', context);
  return context;
})();
const scope = {codes: require('../locale.js').COUNTRY_CODES, countries: [...new Set(events.flatMap(countriesOf))], categories: [...site.CATEGORY_GROUPS], facets: Object.keys(site.FACETS), start: START, end: cutoff};
const shown = ({countries = [], categories = [], only = [], from = START, to = cutoff}) => {
  Object.assign(site, {selectedCountries: new Set(countries), selectedCategories: new Set(categories), selectedFacets: new Set(only)});
  return vm.runInContext('filteredBy()', site).filter(event => event.startDate >= from && event.startDate <= to).length;
};

test('a link opens the view it was copied from', () => {
  const views = [
    {countries: [], categories: [], only: [], from: START, to: cutoff, query: '', tab: 'incidents'},
    {countries: ['Romania', 'Bulgaria'], categories: ['strike_explosion', 'crash'].filter(group => scope.categories.includes(group)), only: ['casualties'], from: '2026-10-01', to: '2026-11-30', query: 'Galați & co', tab: 'news'},
    {countries: ['Greece'], categories: [], only: ['no-daily', 'with-shotdown'], from: START, to: '2026-06-30', query: '', tab: 'incidents'}
  ];
  for (const wanted of views) {
    const search = view.mergeParams('?lang=ro', view.toParams(wanted, scope));
    assert.ok(search.includes('lang=ro'), 'other parameters stay');
    assert.deepEqual(view.fromParams(search, scope), wanted);
  }
  assert.equal(view.mergeParams('', view.toParams(views[0], scope)), '', 'the full register needs no parameters');
});

test('old, broken or hostile links still open the site', () => {
  const read = search => view.fromParams(search, scope);
  const full = read('');
  for (const search of ['?country=ZZ&type=laser&only=__proto__', '?from=2026-13-45&to=soon', '?from=2026-12-01&to=2026-02-01', '?country=&type=,,,&q=%20', '?only=constructor', '?from=2026-02-31&to=2026-04-31']) assert.deepEqual(read(search), full, search);
  assert.deepEqual(read('?country=ro,Romania,bg').countries, ['Romania', 'Bulgaria']);
  assert.equal(read('?from=2020-01-01').from, START);
  assert.equal(read('?to=2099-01-01').to, cutoff);
  assert.equal(read(`?q=${'x'.repeat(5000)}`).query.length, 120);
});

test('copied full-register views freeze the date window across the new year', () => {
  const full = view.fromParams('', scope);
  const search = view.shareParams(full, scope, 'ro');
  const params = new URLSearchParams(search);
  assert.equal(params.get('lang'), 'ro');
  assert.equal(params.get('from'), START);
  assert.equal(params.get('to'), cutoff);
  assert.deepEqual(view.fromParams(search, {...scope, end: '2027-01-05'}), full);
  assert.equal(view.fromParams('?from=2027-01-01&to=2027-01-05', {...scope, end: '2027-01-05'}).from, '2027-01-01');
  assert.equal(view.fromParams('?from=2028-02-29', {...scope, end: '2028-03-01'}).from, '2028-02-29');
});

test('every figure opens exactly the records it counts, for the EU and each country', () => {
  for (const country of ['', ...scope.countries]) {
    const list = country ? stats.inScope(events, country) : events;
    const k = stats.keyFigures(list, cutoff, START), countries = country ? [country] : [];
    assert.equal(shown({countries}), k.total, country);
    assert.equal(shown({countries, from: `${k.month}-01`}), k.monthTotal, country);
    assert.equal(shown({countries, only: ['with-shotdown']}), k.shotdown, country);
    assert.equal(shown({countries, only: ['casualties']}), k.casualties, country);
    assert.equal(shown({countries, only: ['unconfirmed']}), k.unconfirmed, country);
    for (const {key, count} of stats.stages(list)) assert.equal(shown({countries, only: [`with-${key}`]}), count, `${country} ${key}`);
  }
});

test('the parts of the 90-day change add up to it, and each opens its own records', () => {
  const trend = require('../trend-data.js');
  const comparison = trend.rollingComparison(events, cutoff);
  const parts = stats.trendParts(events, comparison, site.isMaritimeVessel);
  const sum = side => parts.reduce((total, part) => total + part[side], 0);
  assert.equal(sum('recent'), comparison.recentTotal);
  assert.equal(sum('previous'), comparison.previousTotal);
  const period = {from: comparison.recentStart, to: comparison.recentEnd};
  const views = {daily: {only: ['daily']}, ships: {categories: ['maritime']}, alerts: {only: ['alerts']}, rest: {only: ['rest']}};
  for (const {key, recent} of parts) assert.equal(shown({...views[key], ...period}), recent, key);
  assert.equal(parts.at(-1).key, 'rest');
});

test('dots that cover each other become one group and lose no record', () => {
  const dot = (id, x, y) => ({id, x, y});
  const groups = view.clusters([dot('a', 0, 0), dot('b', 3, 4), dot('c', 40, 0), dot('d', 0, 6), dot('a', 1, 1)], 11);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.ids.length).sort(), [1, 3], 'two positions of one record count once');
  assert.equal(groups.find(group => group.ids.length === 3).top.id, 'a', 'the dot drawn last is the one on top');
  const many = events.flatMap(event => event.positions.map(({lat, lng}) => ({id: event.id, x: lng * 8, y: -lat * 12})));
  const grouped = view.clusters(many, 11);
  assert.equal(grouped.reduce((n, group) => n + group.points.length, 0), many.length);
  for (const {top, points} of grouped) for (const point of points) assert.ok(Math.hypot(point.x - top.x, point.y - top.y) <= 11);
});

test('near a place: real distances, newest first', () => {
  const km = (a, b) => view.distance({lat: a[0], lng: a[1]}, {lat: b[0], lng: b[1]});
  assert.ok(Math.abs(km([44.4268, 26.1025], [45.1787, 28.8050]) - 228) < 4, 'Bucharest–Tulcea');
  assert.equal(km([45, 28], [45, 28]), 0);
  const tulcea = {lat: 45.18, lng: 28.8};
  const sizes = [25, 50, 100].map(radius => view.nearby(events, tulcea, radius).length);
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
  const list = view.nearby(events, tulcea, 100);
  assert.ok(list.every((event, i) => !i || event.startDate <= list[i - 1].startDate));
  assert.equal(view.nearby(events, {lat: 0, lng: -150}, 100).length, 0);
});

test('the reader\u2019s position stays out of the address, storage and requests', () => {
  const near = section('  // ---- Near a place', '  function closeDetail');
  assert.ok(near.includes('getCurrentPosition'));
  assert.ok(!/fetch\(|localStorage|sessionStorage|sendBeacon|location\.(href|search|hash)|toParams|analytics|goatcounter/i.test(near));
});

test('a copied link shows what is on screen, in the language of its search', () => {
  const lastDay = Math.round((Date.parse(cutoff) - Date.parse(START)) / 86400000);
  const context = {window: {DRONE_VIEW: view}, location: {search: ''}, URLSearchParams, viewScope: {codes: {}, start: START, end: cutoff}, lang: 'de',
    allMode: true, intervalStartDay: 0, intervalEndDay: lastDay, currentDay: lastDay, dayToDate: day => new Date(Date.parse(START) + day * 86400000).toISOString().slice(0, 10), dateRange: () => ''};
  vm.createContext(context);
  vm.runInContext(section('  // The last day on screen', '  // The same filters as a file name') + section('  // A search is written in one language', '  let viewTimer')
    + 'this.link=viewLink;this.end=shownEnd;this.choose=code=>{addressLanguage=code;};', context);
  const full = {countries: [], categories: [], only: [], from: START, to: cutoff, query: '', tab: 'incidents'};
  assert.equal(context.end(), cutoff);
  Object.assign(context, {allMode: false, currentDay: 180});
  assert.equal(context.end(), '2026-06-30', 'a paused replay ends at the playhead');
  assert.equal(context.link({...full, to: context.end()}), 'https://droneincidents.eu/?lang=de&from=2026-01-01&to=2026-06-30');
  assert.equal(context.link({...full, query: 'Rumänien'}), 'https://droneincidents.eu/?lang=de&q=Rum%C3%A4nien&from=2026-01-01&to='+cutoff);
  assert.equal(context.link(full), 'https://droneincidents.eu/?lang=de&from=2026-01-01&to='+cutoff, 'the saved view retains its language and dates');
  context.choose('de');
  assert.equal(context.link(full), 'https://droneincidents.eu/?lang=de&from=2026-01-01&to='+cutoff);
});

test('a position that arrives late does not reopen a panel the reader has closed', () => {
  const shown = [];
  let found, failed;
  const context = {navigator: {geolocation: {getCurrentPosition(ok, no) { found = ok; failed = no; }}}, positionRequest: 0, listPanel: {}, selectedId: null, near: {},
    $: () => ({querySelector: () => ({})}), t: key => key, showNear: place => shown.push(place), renderListPanel: () => shown.push('error'), nearMessage() {}};
  vm.createContext(context);
  vm.runInContext(section('  function locateReader', '  function pickPlace') + 'this.locate=locateReader;', context);
  const position = {coords: {latitude: 45, longitude: 28}};
  context.locate(); found(position);
  assert.equal(shown.length, 1);
  context.locate(); context.listPanel = null; found(position); failed();
  context.listPanel = {}; context.locate(); context.selectedId = 'N279'; found(position); failed();
  context.selectedId = null; context.locate(); const first = found; context.locate(); first(position);
  assert.equal(shown.length, 1);
  found(position);
  assert.equal(shown.length, 2);
});

test('scripts avoid syntax that stops older phones from loading the site', () => {
  const root = path.join(__dirname, '..');
  const files = fs.readdirSync(root, {recursive: true}).map(String).filter(name => name.endsWith('.js') && !/^(vendor|tests|node_modules)/.test(name));
  assert.ok(files.length > 10);
  // Safari understands lookbehind only since 16.4; before that the whole file fails.
  for (const name of files) assert.ok(!/\(\?<[!=]/.test(fs.readFileSync(path.join(root, name), 'utf8')), name);
});
