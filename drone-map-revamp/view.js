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
    if (!validDay(value)) return null;
    if (value < bounds.start || value > bounds.end) {
      if (!finished || value.slice(0, 4) < bounds.start.slice(0, 4)) return null;
      value = value < bounds.start ? bounds.start : bounds.end;
    }
    const next = {...interval, [edge]: value};
    if (next.start <= next.end) return next;
    return finished ? {start: value, end: value} : null;
  }

  // Date.parse normalizes some impossible dates (e.g. February 31) into March.
  // Only accept real calendar dates; links must not quietly select another day.
  function validDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  }

  // The current view as address parameters, so any selection can be linked, cited and
  // opened again. Only what differs from the full register is written. Dates are
  // always both given: a link to "since October" keeps showing the same days after
  // the next update.
  function toParams(view, {codes, start, end}) {
    const params = {};
    if (view.countries?.length) params.country = view.countries.map(country => codes[country] || country).join(',');
    if (view.categories?.length) params.type = view.categories.join(',').replaceAll('_', '-');
    if (view.only?.length) params.only = view.only.join(',');
    if (view.from !== start || view.to !== end) { params.from = view.from; params.to = view.to; }
    if (view.query) params.q = view.query;
    if (view.tab === 'news') params.tab = 'news';
    return params;
  }

  // The reverse. A link can be old, mistyped or cut off, so anything unknown is
  // left out and the rest still applies.
  function fromParams(search, {codes, countries, categories, facets, start, end}) {
    const params = new URLSearchParams(search);
    const list = name => [...new Set((params.get(name) || '').split(',').map(item => item.trim()).filter(Boolean))];
    const named = new Map(countries.flatMap(country => [[fold(country), country], [fold(codes[country] || country), country]]));
    const day = name => {
      const value = params.get(name) || '';
      return validDay(value) ? value : '';
    };
    const clamp = (value, fallback) => !value ? fallback : value < start ? start : value > end ? end : value;
    const from = clamp(day('from'), start), to = clamp(day('to'), end);
    return {
      countries: [...new Set(list('country').map(item => named.get(fold(item))).filter(Boolean))],
      categories: list('type').map(item => item.replaceAll('-', '_')).filter(item => categories.includes(item)),
      only: list('only').filter(item => facets.includes(item)),
      from: from <= to ? from : start,
      to: from <= to ? to : end,
      query: (params.get('q') || '').slice(0, 120).trim(),
      tab: params.get('tab') === 'news' ? 'news' : 'incidents'
    };
  }

  // Replace the view's own parameters and keep the others (the language, for one).
  const VIEW_PARAMS = ['country', 'type', 'only', 'from', 'to', 'q', 'tab'];
  function mergeParams(search, params) {
    const merged = new URLSearchParams(search);
    VIEW_PARAMS.forEach(name => merged.delete(name));
    Object.entries(params).forEach(([name, value]) => merged.set(name, value));
    // Commas are legal in a query and easier to read than %2C.
    const text = merged.toString().replaceAll('%2C', ',');
    return text ? `?${text}` : '';
  }

  // Unlike the live address bar, a copied citation is an explicit snapshot of
  // the date range. Do not copy unrelated tracking or application parameters.
  function shareParams(view, scope, language) {
    return mergeParams('', {...(language ? {lang: language} : {}), ...toParams(view, scope), from: view.from, to: view.to});
  }

  // Great-circle distance in kilometres.
  function distance(a, b) {
    const rad = Math.PI / 180;
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
      + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // Records with a map position inside the circle, newest first.
  const nearby = (events, place, km) => events
    .filter(event => event.positions.some(position => distance(position, place) <= km))
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id.localeCompare(a.id));

  // Dots that cover each other on screen, as groups. Points come in drawing order, the
  // last one on top; every point joins the nearest group whose top dot lies within the
  // radius, so each record is counted once per place and none is lost under another.
  function clusters(points, radius) {
    const groups = [];
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      let nearest = null, least = radius;
      for (const group of groups) {
        const gap = Math.hypot(group.top.x - point.x, group.top.y - point.y);
        if (gap <= least) { nearest = group; least = gap; }
      }
      if (nearest) nearest.points.push(point);
      else groups.push({top: point, points: [point]});
    }
    return groups.map(({top, points: members}) => ({top, points: members, ids: [...new Set(members.map(point => point.id))]}));
  }

  return {fold, matcher, activePreset, typedInterval, toParams, fromParams, mergeParams, shareParams, distance, nearby, clusters};
});
