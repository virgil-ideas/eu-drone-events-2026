'use strict';
// The figures and charts in "Charts & figures" are what the press will quote,
// so every count is checked against the register itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const stats = require('../stats.js');
const charts = require('../charts.js');
const replay = require('../replay-data.js');

const context = {window: {}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../events.js'), 'utf8'), context);
const {events, cutoff, sources} = context.window.DRONE_DATA;
const months = stats.monthsBetween(events, cutoff);

const record = (id, startDate, extra = {}) => ({id, startDate, countries: 'Romania', category: 'flight', stages: ['flight'], sources: ['S1'], title: id, ...extra});

test('months run without gaps from the first record to the cutoff', () => {
  assert.equal(months[0], events.map(event => event.startDate).sort()[0].slice(0, 7));
  assert.equal(months.at(-1), cutoff.slice(0, 7));
  for (let i = 1; i < months.length; i++) assert.equal(stats.previousMonth(months[i]), months[i - 1]);
});

test('monthly totals add up to every record, split into the two outcome groups', () => {
  const series = stats.monthly(events, months);
  assert.equal(series.reduce((sum, item) => sum + item.total, 0), events.length);
  for (const item of series) assert.equal(item.impact + item.quiet, item.total);
  const impact = events.filter(event => ['strike', 'explosion', 'shotdown', 'engaged', 'crash'].includes(event.category)).length;
  assert.equal(series.reduce((sum, item) => sum + item.impact, 0), impact);
});

test('a record counts once in each country it names', () => {
  const rows = stats.byCountry(events, months);
  for (const row of rows) {
    assert.equal(row.total, stats.inScope(events, row.country).length, row.country);
    assert.equal(row.months.reduce((a, b) => a + b, 0), row.total, row.country);
  }
  const twoCountries = [record('A', '2026-01-02', {countries: 'Romania; Bulgaria'}), record('B', '2026-01-03', {countries: 'Romania (offshore EEZ)'})];
  assert.deepEqual(stats.byCountry(twoCountries, ['2026-01']).map(row => [row.country, row.total]), [['Romania', 2], ['Bulgaria', 1]]);
});

test('stages count records that include them, so a record can count in several', () => {
  const sample = [record('A', '2026-01-02', {stages: ['shotdown', 'flight', 'recovery']}), record('B', '2026-01-03', {stages: ['engaged', 'disposal']})];
  const counts = Object.fromEntries(stats.stages(sample).map(row => [row.key, row.count]));
  assert.deepEqual(counts, {flight: 1, alert: 0, shotdown: 2, crash: 0, strike: 0, recovery: 1, disposal: 1});
  for (const row of stats.stages(events)) assert.ok(row.count <= events.length);
});

test('the shoot-down figure and the chart count the same records, and say how many were no confirmed foreign drones', () => {
  const alert = record('alert', '2026-01-02', {recordType: 'civil_protection_air_alert',
    category: 'shotdown', stages: ['shotdown', 'flight', 'alert']});
  const object = record('object', '2026-01-02', {recordClass: 'candidate', category: 'shotdown', stages: ['shotdown']});
  // Flew over the EU and was destroyed later: coloured as a flight, still a shoot-down.
  const later = record('later', '2026-01-03', {category: 'flight', stages: ['flight', 'shotdown']});
  const sample = [alert, object, later];
  const figures = stats.keyFigures(sample, '2026-01-03');
  assert.equal(figures.shotdown, 3);
  assert.equal(figures.shotdownUnconfirmed, 2);
  for (const list of [sample, events, stats.inScope(events, 'Romania')]) {
    assert.equal(stats.keyFigures(list, cutoff).shotdown, stats.stages(list).find(stage => stage.key === 'shotdown').count);
  }
});

test('the note on unconfirmed drones counts candidates and warnings, whatever became of them', () => {
  const sample = [record('drone', '2026-01-02'), record('candidate', '2026-01-02', {recordClass: 'candidate'}),
    record('warning', '2026-01-03', {recordType: 'civil_protection_air_alert', category: 'alert', stages: ['alert']}),
    record('selected', '2026-01-03', {recordType: 'selected_civil_protection_alert', category: 'alert', stages: ['alert']})];
  const figures = stats.keyFigures(sample, '2026-01-03');
  assert.equal(figures.unconfirmed, 3);
  assert.equal(figures.monthUnconfirmed, 3);
  // Balloons are in the register's confirmed-incursion scope when entry is verified;
  // the Romanian balloon episode is not an alert-only record.
  const balloon = events.find(event => event.id === 'N254');
  assert.equal(balloon.recordType, 'reported_balloon_incursion');
  assert.ok(balloon.stages.includes('alert'));
  assert.ok(balloon.stages.includes('shotdown'));
  assert.ok(!stats.droneUnconfirmed(balloon));
  const smuggling = events.find(event => event.id === 'N283');
  assert.equal(smuggling.recordType, 'cross_border_balloon_smuggling');
  assert.ok(!stats.droneUnconfirmed(smuggling));
});

test('no percentage is quoted on fewer than ten earlier records', () => {
  assert.equal(stats.percentChange(3, 1), null);
  assert.equal(stats.percentChange(6, 0), null);
  assert.equal(stats.percentChange(12, 10), 12 / 10 - 1);
  assert.equal(stats.percentChange(10, 10), 0);
});

test('a country\u2019s figures cover the whole register, not the months since its first record', () => {
  for (const country of ['Sweden', 'Greece', 'Bulgaria']) {
    assert.equal(stats.keyFigures(stats.inScope(events, country), cutoff).firstDate, '2026-01-01');
  }
});

test('only dates that say more than the day itself carry a note', () => {
  const note = (startDate, dateLabel) => stats.hasDateNote({startDate, dateLabel});
  assert.equal(note('2026-12-24', '2026-12-24'), false);
  assert.equal(note('2026-12-24', '24 December 2026'), false);
  assert.equal(note('2026-08-01', '1 August 2026'), false);
  assert.equal(note('2026-12-24', '24 December 2026 (evening)'), true);
  assert.equal(note('2026-12-24', '24–25 December 2026'), true);
  assert.equal(note('2026-12-24', '23 December 2026'), true);
});

test('the calendar has every day to the cutoff and every record on its first date', () => {
  const days = stats.daily(events, cutoff);
  const start = Date.parse(`${months[0].slice(0, 4)}-01-01T00:00:00Z`);
  assert.equal(days.length, (Date.parse(`${cutoff}T00:00:00Z`) - start) / 86400000 + 1);
  assert.equal(days.at(-1).date, cutoff);
  assert.equal(days.reduce((sum, day) => sum + day.n, 0), events.length);
});

test('sourcing bins and publishers come from the cited sources', () => {
  const result = stats.sourcing(events, sources);
  assert.equal(result.bins.reduce((sum, bin) => sum + bin.count, 0), events.length);
  assert.equal(result.single + result.multiple, events.length);
  assert.equal(result.single, events.filter(event => new Set(event.sources).size <= 1).length);
  assert.ok(result.publishers.every((row, i, all) => i === 0 || all[i - 1].count >= row.count));
});

test('vessel names follow the register titles', () => {
  const name = title => stats.vesselName({title});
  assert.equal(name('Off Byala · CHELSEA 3 drone strike'), 'CHELSEA 3');
  assert.equal(name('ALFA WATAN / ABLE · offshore drone attack'), 'ALFA WATAN / ABLE');
  assert.equal(name('HS Dignity off Krapets · Drone strike and sinking'), 'HS Dignity');
  assert.equal(name('Royad Mammadov · reported drone attack'), 'Royad Mammadov');
  assert.equal(name('Sea Destiny near Sulina · Suspected attempted drone attack'), 'Sea Destiny');
  // Every ship in the title, however many.
  assert.equal(name('GMA SULTAN and QUEEN B II · reported drone strikes near Sulina'), 'GMA SULTAN, QUEEN B II');
  assert.equal(name('ALPHA, BRAVO 2 and CHARLIE off Sulina · Reported drone strikes'), 'ALPHA, BRAVO 2, CHARLIE');
});

test('ship rows list the escalation records in date order and mark unconfirmed claims', () => {
  const escalation = replay.maritimeEscalation(events, cutoff);
  const rows = stats.ships(escalation.records);
  assert.equal(rows.length, escalation.records.length);
  assert.ok(rows.every((row, i) => i === 0 || rows[i - 1].date <= row.date));
  for (const row of rows) {
    const source = events.find(event => event.id === row.id);
    assert.equal(row.confirmed, !['suspected_maritime_drone_attack', 'unconfirmed_offshore_drone_strike'].includes(source.recordType), row.id);
    assert.equal(row.casualties, source.casualties === true, row.id);
  }
});

test('the month figure compares the same days of the previous month', () => {
  const sample = [record('A', '2026-02-05'), record('B', '2026-02-20'), record('C', '2026-03-02'), record('D', '2026-03-09')];
  const figures = stats.keyFigures(sample, '2026-03-10');
  assert.equal(figures.monthTotal, 2);
  assert.equal(figures.previousSameDays, 1);
  assert.equal(figures.monthChange, null, 'one earlier record gives no percentage');
  assert.equal(figures.monthComplete, false);
  assert.equal(figures.monthIsRecord, false, 'February had as many records');
  const ahead = stats.keyFigures([...sample, record('E', '2026-03-10')], '2026-03-10');
  assert.equal(ahead.monthIsRecord, true);
  // A 31-day month after a 28-day one still compares every earlier day.
  assert.equal(stats.keyFigures([record('A', '2026-02-28'), record('B', '2026-03-31')], '2026-03-31').previousSameDays, 1);
});

test('headline figures match the register', () => {
  const figures = stats.keyFigures(events, cutoff);
  assert.equal(figures.total, events.length);
  assert.equal(figures.casualties, events.filter(event => event.casualties === true).length);
  assert.equal(figures.latest.startDate, events.map(event => event.startDate).sort().at(-1));
  assert.equal(figures.countries.length, new Set(events.flatMap(stats.countriesOf)).size);
});

test('chart scenes render to SVG with escaped tooltips and no invalid numbers', () => {
  const scenes = [
    charts.columns({width: 600, items: [{label: 'Jan', total: 0, segments: [{value: 0, color: '#000'}], tip: '<b>"x"</b>'}, {label: 'Feb', total: 3, segments: [{value: 1, color: '#c00'}, {value: 2, color: '#00c'}], tip: 'Feb', data: {month: '2026-02'}}]}),
    charts.rankedBars({width: 400, rows: [{label: 'Flight', value: 4, valueText: '4', dot: '#00c', tip: 't'}, {label: 'Crash', value: 0, valueText: '0', tip: 't'}]}),
    charts.calendar({width: 700, days: stats.daily(events, cutoff), monthLabel: month => month, tipFor: day => day.date}),
    charts.smallMultiples({width: 500, firstLabel: 'Jan', lastLabel: 'Nov', rows: stats.byCountry(events, months).map(row => ({label: row.country, totalText: String(row.total), values: row.months})), tipFor: () => 'tip'}),
    charts.shipRows({width: 700, start: '2026-10-05', end: cutoff, ticks: [{date: '2026-10-05', text: '5 Oct'}], items: stats.ships(replay.maritimeEscalation(events, cutoff).records).map(row => ({...row, code: 'RO', dateText: row.date, tip: row.name}))})
  ];
  for (const scene of scenes) {
    const svg = charts.toSVG(scene, 'Chart & "label"');
    assert.ok(!/NaN|undefined|Infinity/.test(svg), svg.slice(0, 200));
    assert.ok(scene.height > 0);
  }
  const svg = charts.toSVG(scenes[0]);
  assert.match(svg, /data-tip="&lt;b&gt;&quot;x&quot;&lt;\/b&gt;"/);
  assert.match(svg, /data-month="2026-02"/);
  const cells = charts.toSVG(scenes[2]).match(/data-day=/g) || [];
  assert.equal(cells.length, stats.daily(events, cutoff).filter(day => day.n).length);
});

test('January compares with December and the calendar retains 2026', () => {
  const sample = [record('A', '2026-01-02'), record('B', '2026-12-02'), record('C', '2027-01-02')];
  const cutoff = '2027-01-03';
  const figures = stats.keyFigures(sample, cutoff);
  assert.equal(figures.total, 3);
  assert.equal(figures.previousMonth, '2026-12');
  assert.equal(figures.previousSameDays, 1);
  assert.equal(figures.monthTotal, 1);
  assert.equal(stats.monthsBetween(sample, cutoff).length, 13);
  assert.equal(stats.daily(sample, cutoff)[0].date, '2026-01-01');
  assert.equal(stats.daily(sample, cutoff).at(-1).date, cutoff);
});

test('month labels and totals on the share cards never touch, in any language or across years', t => {
  t.after(() => { delete globalThis.Path2D; });
  globalThis.Path2D = class {};
  const languages = fs.readdirSync(path.join(__dirname, '../i18n')).map(file => file.replace(/\.js$/, ''));
  for (const language of languages) for (const count of [1, 12, 13, 24, 36]) {
    const names = style => i => new Intl.DateTimeFormat(language, {month: style, timeZone: 'UTC'}).format(Date.UTC(2026, i, 1));
    const months = Array.from({length: count}, (_, i) => ({label: names('short')(i), initial: names('narrow')(i),
      year: i % 12 ? '' : String(2026 + i / 12), value: 200 + i, valueText: String(200 + i), highlight: true}));
    const written = [];
    const ctx = {fill() {}, fillText(value, x, y) { written.push({value, x, y, width: charts.measure(value, parseFloat(this.font.split(' ')[1]))}); }};
    charts.drawCardColumns(ctx, months, {x: 80, y: 660, w: 920, h: 200});
    const rows = Map.groupBy(written, item => item.y === 834 ? 'month' : item.y === 860 ? 'year' : 'total');
    assert.deepEqual([...rows.keys()].sort(), ['month', 'total', 'year']);
    for (const row of rows.values()) row.slice(1).forEach((item, i) => {
      assert.ok(row[i].x + row[i].width / 2 < item.x - item.width / 2, `${language}, ${count} months: ${row[i].value} touches ${item.value}`);
    });
    assert.deepEqual(rows.get('year').map(item => item.value), months.map(month => month.year).filter(Boolean));
  }
});

test('drawn maps always keep every record inside the frame', () => {
  const inside = (positions, bounds) => positions.every(({lat, lng}) => lat > bounds.minLat && lat < bounds.maxLat && lng > bounds.minLng && lng < bounds.maxLng);
  const registered = events.flatMap(event => event.positions);
  assert.ok(inside(registered, charts.mapBounds(registered, 2.2, 3.5)));
  for (const outlier of [{lat: 48.85, lng: 2.35}, {lat: 38.7, lng: -9.1}, {lat: 69.6, lng: 18.9}, {lat: 28.1, lng: -15.4}]) {
    for (const positions of [[outlier], [...registered, outlier]]) {
      const bounds = charts.mapBounds(positions, 2.2, 3.5);
      assert.ok(inside(positions, bounds), JSON.stringify(outlier));
      assert.ok(bounds.minLng < bounds.maxLng && bounds.minLat < bounds.maxLat);
    }
  }
});

test('the headline sentence names both years once the register crosses New Year, in every language', () => {
  const strings = {window: {}};
  vm.createContext(strings);
  const folder = path.join(__dirname, '../i18n');
  for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.js'))) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), strings);
  const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  for (const [language, dictionary] of Object.entries(strings.window.DRONE_I18N)) {
    const long = new Intl.DateTimeFormat(language, {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
    const helper = app.match(/const periodStart = [^\n]+/)[0];
    const context = {longDate: date => long.format(new Date(date)), utcDate: date => new Date(date),
      format: {dayMonth: new Intl.DateTimeFormat(language, {day: 'numeric', month: 'long', timeZone: 'UTC'})}};
    vm.createContext(context);
    const start = to => vm.runInContext(`{ ${helper} periodStart('2026-01-01', '${to}'); }`, context);
    for (const key of ['charts.sentence.period', 'charts.sentence.periodCountry']) {
      const form = new Intl.PluralRules(language).select(334);
      const text = dictionary[key][form].replace('{n}', '334').replace('{country}', 'X').replace('{start}', start('2027-01-10')).replace('{date}', context.longDate('2027-01-10'));
      assert.match(text, /2026/, `${language}: ${text}`);
      assert.match(text, /2027/, `${language}: ${text}`);
    }
    assert.ok(!/\{year\}/.test(JSON.stringify(dictionary['charts.sentence.period'])));
    assert.ok(!start('2026-12-24').includes('2026'), 'within one year the start needs no year of its own');
  }
});
