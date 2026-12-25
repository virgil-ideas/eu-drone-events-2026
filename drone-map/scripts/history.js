#!/usr/bin/env node
'use strict';
/* What every update of the register added, changed or withdrew, read from git.

   The deploy job runs this before publishing. It writes changes.json, which the map
   and the updates page read, and one Atom feed per language and country. Neither is
   committed: the commits to drone-map/data/events.json are the record, so an update
   needs no extra step and the list cannot disagree with the data.

   Usage: node drone-map/scripts/history.js [--out DIR]
   Needs the full history (actions/checkout with fetch-depth: 0). */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const REVAMP = path.join(ROOT, 'drone-map-revamp');
const SITE = 'https://droneincidents.eu';
const DATA = 'drone-map/data/events.json';
const FEED_ENTRIES = 40;
const CHANGES = require(path.join(REVAMP, 'changes.js'));
const LOCALE = require(path.join(REVAMP, 'locale.js'));
const REPLAY = require(path.join(REVAMP, 'replay-data.js'));

// What a reader would call the change. Fields that only serve the research (review
// dates, provenance, matching keys) are left out: they change nothing about a record.
const ASPECTS = {
  status: ['status', 'recordClass', 'recordType', 'category', 'categories', 'stages', 'classificationNote'],
  place: ['startDate', 'endDate', 'dateLabel', 'location', 'countries', 'positions', 'positionNote'],
  account: ['title', 'circumstances', 'vehicle', 'route', 'payload', 'reported_UAVs', 'reported_airspace_violations', 'reported_FIR_infractions'],
  impact: ['impact', 'casualties'],
  response: ['response'],
  attribution: ['attribution'],
  uncertainty: ['uncertainty'],
  sources: ['sources']
};

const records = data => new Map((Array.isArray(data) ? data : Object.values(data)).map(record => [record.id, record]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The difference between two states of the register.
function compare(before, after) {
  // A field that no record had before is a new column, not new facts about each record.
  const known = new Set([...before.values()].flatMap(record => Object.keys(record)));
  const added = [], withdrawn = [], changed = {};
  for (const [id, record] of after) {
    const old = before.get(id);
    if (record.recordClass === 'excluded') {
      if (old && old.recordClass !== 'excluded') withdrawn.push(id);
      continue;
    }
    if (!old || old.recordClass === 'excluded') { added.push(id); continue; }
    const aspects = Object.entries(ASPECTS).filter(([, fields]) => fields.some(field => known.has(field)
      && !(field === 'sources' ? same([...old.sources].sort(), [...record.sources].sort()) : same(old[field], record[field]))))
      .map(([aspect]) => aspect);
    if (aspects.length) changed[id] = aspects;
  }
  return {added, changed, withdrawn};
}

const DAY = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit'});

// snapshots: [{at, records}] oldest first. The first one is the starting point.
function updatesFrom(snapshots) {
  const updates = [];
  for (let i = 1; i < snapshots.length; i++) {
    const change = compare(snapshots[i - 1].records, snapshots[i].records);
    if (!change.added.length && !change.withdrawn.length && !Object.keys(change.changed).length) continue;
    const at = new Date(snapshots[i].at);
    updates.push({at: at.toISOString(), day: DAY.format(at), ...change});
  }
  return updates.reverse();
}

function readHistory() {
  const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], {encoding: 'utf8', maxBuffer: 1 << 28});
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
    throw new Error('The full git history is needed. Check out with fetch-depth: 0, or run git fetch --unshallow.');
  }
  return git('log', '--first-parent', '--reverse', '--format=%H %cI', 'HEAD', '--', DATA).trim().split('\n').map(line => {
    const [commit, at] = line.split(' ');
    return {at, records: records(JSON.parse(git('show', `${commit}:${DATA}`)))};
  });
}

// ---- Feeds --------------------------------------------------------------------
const xml = value => String(value ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]))
  // Control characters are not allowed in XML at all.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const countriesOf = record => record.countries.replace(/\([^()]*\)/g, '').split(';').map(name => name.trim()).filter(Boolean);
const scopeFile = name => name.toLowerCase().replace(/[^a-z]+/g, '-');

function feed({code, scope, updates, site}) {
  const {t, country, long} = LOCALE.create(site.translations, code);
  const name = scope === 'all' ? t('charts.scopeAll') : scope === 'ships' ? t('charts.tile.ships') : country(scope);
  const self = `${SITE}/feeds/${code}/${scopeFile(scope)}.xml`;
  const inScope = record => scope === 'all' || (scope === 'ships' ? site.ships.has(record.id) : countriesOf(record).includes(scope));
  const entries = [];
  // The text of a record is always today's. An older entry says when it was last
  // updated, so nobody reads "18 December" above something learned on the 19th.
  const updatedOn = new Map();
  const days = CHANGES.byDay(updates);
  // A reinstatement is a new announcement, but must not reuse the original
  // Atom entry ID. Keep the original entry's ID stable across future builds.
  const firstAdded = new Map();
  for (const {day, rows} of days) for (const {id, kind} of rows) if (kind === 'new') firstAdded.set(id, day);
  for (const {day, rows} of days) {
    for (const {id, kind, aspects, at} of rows) {
      const later = updatedOn.get(id);
      if (!later) updatedOn.set(id, {day, at});
      const record = site.records.get(id);
      if (!record || !inScope(record)) continue;
      // A record withdrawn since then is announced once, by its withdrawal.
      const withdrawn = site.excluded.has(id);
      if (withdrawn !== (kind === 'withdrawn') || (withdrawn && later)) continue;
      const copy = withdrawn ? {headline: record.title, description: record.exclusionReason}
        : (code !== 'en' && site.copy[code]?.[id]) || site.copy.en[id];
      const link = code === 'en' || withdrawn ? `${SITE}/${record.page}` : `${SITE}/?lang=${code}#${record.page.split('/')[1]}`;
      const title = kind === 'new' ? copy.headline : t(kind === 'withdrawn' ? 'updates.feedWithdrawn' : 'updates.feedChanged', {headline: copy.headline});
      const text = [later && !withdrawn ? t('updates.recordChanged', {list: long(later.day)}) : '', copy.description, kind === 'changed' ? t('updates.fields', {list: aspects.map(aspect => t(`updates.field.${aspect}`)).join(', ')}) : ''].filter(Boolean).join('\n\n');
      entries.push(`  <entry>
    <id>tag:droneincidents.eu,2026:record/${id}${kind === 'new' && firstAdded.get(id) === day ? '' : `/${day}`}</id>
    <title>${xml(title)}</title>
    <link rel="alternate" type="text/html" href="${xml(link)}"/>
    <published>${at}</published>
    <updated>${later?.at || at}</updated>
    <category term="${kind}"/>
${countriesOf(record).map(item => `    <category term="${xml(item)}" label="${xml(country(item))}"/>`).join('\n')}
    <summary>${xml(text)}</summary>
  </entry>`);
      if (entries.length === FEED_ENTRIES) break;
    }
    if (entries.length === FEED_ENTRIES) break;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${code}">
  <id>${self}</id>
  <title>${xml(t('updates.feedTitle', {scope: name}))}</title>
  <subtitle>${xml(t('sidebar.foot'))}</subtitle>
  <link rel="self" type="application/atom+xml" href="${self}"/>
  <link rel="alternate" type="text/html" href="${SITE}/${code === 'en' ? '' : `?lang=${code}`}"/>
  <updated>${updates[0].at}</updated>
  <author><name>droneincidents.eu</name><uri>${SITE}/</uri></author>
  <rights>CC BY 4.0</rights>
${entries.join('\n')}
</feed>
`;
}

// The published texts and records, from the same files the site loads.
function readSite() {
  const context = {window: {}};
  vm.createContext(context);
  const run = file => vm.runInContext(fs.readFileSync(path.join(REVAMP, file), 'utf8'), context);
  ['events.js', 'pages-data.js'].forEach(run);
  for (const code of Object.keys(LOCALE.LANGUAGES)) {
    run(`i18n/${code}.js`);
    if (code !== 'en') run(`i18n/pages/${code}.js`);
  }
  const {DRONE_DATA: data, DRONE_PAGES: english, DRONE_PAGES_I18N: translated, DRONE_I18N: translations} = context.window;
  return {
    translations, copy: {...translated, en: english},
    records: new Map([...data.events, ...data.excluded].map(record => [record.id, record])),
    excluded: new Set(data.excluded.map(record => record.id)),
    countries: [...new Set(data.events.flatMap(countriesOf))].sort(),
    ships: new Set(REPLAY.maritimeEscalation(data.events, data.cutoff).ships.map(record => record.id))
  };
}

function main() {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? path.resolve(process.argv[at + 1]) : REVAMP;
  const snapshots = readHistory();
  const updates = updatesFrom(snapshots);
  if (!updates.length) throw new Error('The history holds no update of the register.');
  const site = readSite();
  fs.mkdirSync(out, {recursive: true});
  fs.writeFileSync(path.join(out, 'changes.json'), JSON.stringify({schemaVersion: 1, since: DAY.format(new Date(snapshots[0].at)), updates}));
  const scopes = ['all', 'ships', ...site.countries];
  for (const code of Object.keys(LOCALE.LANGUAGES)) {
    fs.mkdirSync(path.join(out, 'feeds', code), {recursive: true});
    for (const scope of scopes) fs.writeFileSync(path.join(out, 'feeds', code, `${scopeFile(scope)}.xml`), feed({code, scope, updates, site}));
  }
  console.log(`Wrote ${updates.length} updates since ${DAY.format(new Date(snapshots[0].at))} and ${scopes.length * Object.keys(LOCALE.LANGUAGES).length} feeds.`);
}

module.exports = {compare, updatesFrom, records, feed, readSite, scopeFile, ASPECTS};
if (require.main === module) {
  try { main(); } catch (error) { console.error(`History error: ${error.message}`); process.exit(1); }
}
