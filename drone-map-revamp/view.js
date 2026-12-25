/* What the reader is looking at: search matching and the dates and filters of the
   current view. Pure functions, shared by the interface and the Node tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DRONE_VIEW = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';

  // Letters that Unicode does not split into a base letter and an accent.
  const LETTERS = {ł: 'l', ø: 'o', đ: 'd', ð: 'd', ħ: 'h', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ς: 'σ'};

  // Case and accents never decide a match, so "Galati" finds Galați and
  // "pyhajarvi" finds Pyhäjärvi.
  const fold = value => String(value ?? '').toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[łøđðħıßæœþς]/g, letter => LETTERS[letter]);

  // Every word of the query has to appear somewhere in the record.
  function matcher(query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return text => words.every(word => text.includes(word));
  }

  // The preset whose dates and types are the ones on screen. When two presets mean
  // the same days ("last 30 days" on the 30th), the one last clicked wins.
  function activePreset(state, presets, lastClicked = '') {
    const matches = presets.filter(preset => preset.start === state.start && preset.end === state.end
      && (!preset.only || (state.categories.length === 1 && state.categories[0] === preset.only)));
    return (matches.find(preset => preset.name === lastClicked) || matches.find(preset => preset.only) || matches[0])?.name || '';
  }

  // A date typed into the From or To box. Browsers report every intermediate state
  // ("0002-09-15" after the first digit of the year), so a date outside the register,
  // or on the wrong side of the other box, waits until the reader leaves the field.
  function typedInterval(edge, value, interval, bounds, finished) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    if (value < bounds.start || value > bounds.end) {
      if (!finished || value.slice(0, 4) < bounds.start.slice(0, 4)) return null;
      value = value < bounds.start ? bounds.start : bounds.end;
    }
    const next = {...interval, [edge]: value};
    if (next.start <= next.end) return next;
    return finished ? {start: value, end: value} : null;
  }

  return {fold, matcher, activePreset, typedInterval};
});
