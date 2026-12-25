'use strict';
// What each update of the register changed. changes.json is written from the git
// history when the site deploys (drone-map/scripts/history.js); these functions
// read it. No DOM, so the tests, the map and the updates page share them.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DRONE_CHANGES = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const valid = data => data?.schemaVersion === 1 && Array.isArray(data.updates) && data.updates.length > 0;

  // Updates come newest first. One row per record and day: a record added and then
  // corrected the same day is simply new, and one withdrawn that day is withdrawn.
  function byDay(updates, after = '') {
    const days = new Map();
    for (const update of updates) {
      if (after && update.at <= after) break;
      if (!days.has(update.day)) days.set(update.day, new Map());
      const rows = days.get(update.day);
      const put = (id, kind, aspects = []) => {
        const row = rows.get(id);
        if (!row) { rows.set(id, {id, kind, aspects: [...aspects], at: update.at}); return; }
        // Newest first, so what is already there came later the same day.
        // A later reinstatement wins over an earlier withdrawal, and vice versa.
        if (row.kind === 'changed' && kind !== 'changed') row.kind = kind;
        aspects.forEach(aspect => { if (!row.aspects.includes(aspect)) row.aspects.push(aspect); });
      };
      (update.withdrawn || []).forEach(id => put(id, 'withdrawn'));
      (update.added || []).forEach(id => put(id, 'new'));
      Object.entries(update.changed || {}).forEach(([id, aspects]) => put(id, 'changed', aspects));
    }
    const order = {withdrawn: 0, new: 1, changed: 2};
    return [...days].map(([day, rows]) => ({day, rows: [...rows.values()].sort((a, b) => order[a.kind] - order[b.kind] || b.id.localeCompare(a.id))}));
  }

  // How many different records are new, changed or withdrawn after a moment.
  function count(updates, after = '') {
    const kinds = new Map();
    for (const {rows} of byDay(updates, after)) for (const {id, kind} of rows) {
      const known = kinds.get(id);
      if (!known || (known === 'changed' && kind !== 'changed')) kinds.set(id, kind);
    }
    const total = kind => [...kinds.values()].filter(value => value === kind).length;
    return {added: total('new'), changed: total('changed'), withdrawn: total('withdrawn')};
  }

  // When one record was added and changed. "added" is null for records that were
  // already there when the history begins.
  function ofRecord(updates, id) {
    const days = byDay(updates).map(({day, rows}) => ({day, row: rows.find(row => row.id === id)})).filter(({row}) => row);
    return {
      added: days.find(({row}) => row.kind === 'new')?.day || null,
      changed: days.filter(({row}) => row.kind === 'changed').map(({day, row}) => ({day, aspects: row.aspects}))
    };
  }

  // The update this reader saw last. Reloading or coming back within four hours
  // continues the same visit, so the note does not vanish after one look.
  const VISIT = 4 * 3600000;
  function visit(stored, newest, now) {
    let last = null;
    try { last = JSON.parse(stored); } catch { /* Start again. */ }
    const known = last && typeof last.seen === 'string' && typeof last.time === 'number' && last.time <= now;
    const after = !known ? '' : now - last.time < VISIT ? last.after || '' : last.seen;
    return {after, store: JSON.stringify({seen: newest, after, time: now})};
  }

  return {valid, byDay, count, ofRecord, visit};
});
