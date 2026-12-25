'use strict';
// The Black Sea escalation in order, one ship record per step. The steps are ordinary
// text; the map behind them is drawn from the site's own outlines, without tiles, and
// moves to the record being read. New ship records join by themselves.
window.DRONE_SITE.open().then(site => {
  const {t, data, escape, copyOf, recordHref, countriesOf, country, format} = site;
  const $ = id => document.getElementById(id);
  const {records, precursors, startDate, endDate} = window.DRONE_REPLAY.maritimeEscalation(data.events, data.cutoff);
  const COLORS = {strike: '#ff6b5e', explosion: '#ff6b5e', crash: '#ff9d4d', recovery: '#f0d23c', flight: '#6aa9ec', shotdown: '#b48be6', engaged: '#b48be6', disposal: '#8fb6bd', alert: '#aab5c2'};
  const day = value => new Date(`${value}T00:00:00Z`);
  const range = (from, to) => format.shortYear.formatRange(day(from), day(to));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- The steps ----------------------------------------------------------------
  $('story-range').textContent = range(startDate, endDate);
  $('story-lede').textContent = t('revamp.darkTurnBody', {count: t('records.count', {n: records.length})});
  const tags = event => [
    `<span style="--c:${COLORS[event.category]}"><i aria-hidden="true"></i>${escape(t(`cat.${event.category}`))}</span>`,
    event.casualties ? `<span class="casualties">${escape(t('revamp.casualtyBadge'))}</span>` : '',
    event.recordClass === 'candidate' ? `<span class="open">${escape(t('facet.unconfirmed'))}</span>` : ''
  ].join('');
  const card = (event, i) => {
    const copy = copyOf(event);
    const when = event.endDate && event.endDate !== event.startDate ? range(event.startDate, event.endDate) : site.long(event.startDate);
    return `<section class="step" id="${event.id}" data-step="${event.id}">
      <article>
        <p class="eyebrow">${escape(t('story.step', {n: i + 1, total: records.length}))} · <time datetime="${event.startDate}">${escape(when)}</time> · ${escape(countriesOf(event).map(country).join(', '))}</p>
        <h2 lang="${copy.lang}">${escape(copy.headline)}</h2>
        <p class="tags">${tags(event)}</p>
        <p lang="${copy.lang}">${escape(copy.description)}</p>
        <p class="more"><a href="${escape(recordHref(event))}">${escape(t('story.open'))} →</a> <small>${escape(event.id)} · ${escape(t('detail.sources', {n: event.sources.length}))}</small></p>
      </article>
    </section>`;
  };
  const before = precursors.length ? `<section class="step" data-step="before"><article>
      <h2>${escape(t('story.before'))}</h2>
      <ul class="before">${precursors.map(event => `<li><time datetime="${event.startDate}">${escape(site.long(event.startDate))}</time><a href="${escape(recordHref(event))}" lang="${copyOf(event).lang}">${escape(copyOf(event).headline)}</a></li>`).join('')}</ul>
    </article></section>` : '';
  $('steps').innerHTML = before + records.map(card).join('');
  document.querySelector('.outro').hidden = false;
  $('story-figures').innerHTML = [
    [t('charts.tile.ships'), records.length],
    [t('charts.tile.casualties'), records.filter(event => event.casualties).length],
    [t('facet.unconfirmed'), records.filter(event => event.recordClass === 'candidate').length]
  ].map(([label, n]) => `<div><dt>${escape(label)}</dt><dd>${format.number.format(n)}</dd></div>`).join('');
  $('story-map').href = `../?type=maritime&from=${startDate}&to=${data.cutoff}`;

  // ---- The map ----------------------------------------------------------------------
  // Map units: hundredths of a degree of longitude, on the web map's projection.
  const unit = (lat, lng) => [lng * 100, -Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 18000 / Math.PI];
  const outline = window.DRONE_GEO.paths(unit);
  const land = new Path2D(outline.land), borders = new Path2D(outline.borders);
  const PLACES = [['Sulina', 45.157, 29.655], ['Constanța', 44.173, 28.65], ['Varna', 43.205, 27.92], ['Burgas', 42.497, 27.47], ['Odesa', 46.485, 30.735], ['İstanbul', 41.015, 28.98]];
  const canvas = $('sea'), ctx = canvas.getContext('2d');
  let W = 0, H = 0, ratio = 1, wide = true;
  const overview = () => ({lat: 44.1, lng: wide ? 31 : 30.3, span: wide ? 6.4 : 9.5});
  const view = event => {
    const lats = event.positions.map(p => p.lat), lngs = event.positions.map(p => p.lng);
    const spread = Math.max(...lats) - Math.min(...lats);
    return {lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2, span: Math.max(wide ? 2.6 : 4.2, spread * 2.4)};
  };
  let camera = null, from = null, target = null, moved = 0, active = 'intro', frame = 0;

  // While the camera stands still only the ring moves, so the outlines are kept as a
  // picture instead of being drawn again for every frame.
  const still = document.createElement('canvas'), stillCtx = still.getContext('2d');
  let stillKey = '';
  function drawLand(c, scale, x, y) {
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.fillStyle = '#0d1b21';
    c.fillRect(0, 0, W, H);
    c.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * x, ratio * y);
    c.lineJoin = 'round';
    c.fillStyle = '#1b353f';
    c.fill(land, 'evenodd');
    c.lineWidth = 1 / scale;
    c.strokeStyle = '#33525c';
    c.stroke(borders);
    c.lineWidth = 1.5 / scale;
    c.strokeStyle = '#5b828c';
    c.stroke(land);
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function draw(now) {
    frame = 0;
    if (target) {
      const share = calm ? 1 : Math.min(1, (now - moved) / 1100), ease = share < 0.5 ? 4 * share ** 3 : 1 - (-2 * share + 2) ** 3 / 2;
      const mix = (a, b) => a + (b - a) * ease;
      camera = {lat: mix(from.lat, target.lat), lng: mix(from.lng, target.lng), span: Math.exp(mix(Math.log(from.span), Math.log(target.span)))};
      if (share === 1) target = null;
    }
    const scale = H / (camera.span * 140);
    const [cx, cy] = unit(camera.lat, camera.lng);
    // The cards cover the left side on a wide screen and the lower part on a phone.
    const fx = wide ? W * 0.68 : W / 2, fy = wide ? H / 2 : H * 0.27;
    const at = (lat, lng) => { const [x, y] = unit(lat, lng); return [fx + (x - cx) * scale, fy + (y - cy) * scale]; };
    if (target) drawLand(ctx, scale, fx - cx * scale, fy - cy * scale);
    else {
      const key = [W, H, ratio, scale, cx, cy].join();
      if (key !== stillKey) {
        still.width = canvas.width;
        still.height = canvas.height;
        drawLand(stillCtx, scale, fx - cx * scale, fy - cy * scale);
        stillKey = key;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(still, 0, 0);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    ctx.textAlign = 'center';
    for (const label of window.DRONE_GEO.labels) {
      const [x, y] = at(label.lat, label.lng);
      if (x < 40 || x > W - 40 || y < 80 || y > H - 20) continue;
      ctx.font = `${label.sea ? 'italic 600' : '700'} ${wide ? 15 : 12}px "DM Sans", system-ui, sans-serif`;
      ctx.fillStyle = label.sea ? '#4b7a8c' : '#6f929b';
      ctx.fillText((label.key ? t(label.key) : country(label.country)).toLocaleUpperCase(site.locale), x, y);
    }
    ctx.textAlign = 'left';
    ctx.font = '600 13px "DM Sans", system-ui, sans-serif';
    for (const [name, lat, lng] of PLACES) {
      const [x, y] = at(lat, lng);
      if (x - 12 - ctx.measureText(name).width < 4) continue;
      ctx.fillStyle = '#c4d6da';
      ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.textAlign = 'right';
      ctx.fillText(name, x - 8, y + 4);
    }

    // Everything up to the record being read stays on the map.
    const index = records.findIndex(event => event.id === active);
    const shown = active === 'intro' || active === 'before' ? [] : active === 'outro' ? records : records.slice(0, index + 1);
    const dots = [...(active === 'intro' ? [] : precursors), ...shown];
    for (const event of dots) for (const position of event.positions) {
      if (event.id === active) continue;
      const [x, y] = at(position.lat, position.lng);
      ctx.beginPath();
      ctx.arc(x, y, active === 'outro' ? 6 : 5, 0, Math.PI * 2);
      ctx.fillStyle = `${COLORS[event.category]}${precursors.includes(event) && active !== 'before' ? '55' : 'aa'}`;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#0d1b21';
      ctx.stroke();
    }
    const current = records[index];
    if (current) for (const position of current.positions) {
      const [x, y] = at(position.lat, position.lng), color = COLORS[current.category];
      const phase = calm ? 0.45 : (now % 2200) / 2200;
      ctx.beginPath();
      ctx.arc(x, y, 14 + phase * 34, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = color + Math.round((1 - phase) * 200).toString(16).padStart(2, '0');
      ctx.stroke();
      // A dashed ring: the position is approximate.
      ctx.beginPath();
      ctx.arc(x, y, 24, 0, Math.PI * 2);
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff88';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    if (current) {
      // One label under the record's positions, however many there are.
      const points = current.positions.map(({lat, lng}) => at(lat, lng)), {precision} = current.positions[0];
      ctx.font = '600 13px "DM Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e6eff1';
      ctx.fillText(t(precision === 'locality' ? 'tooltip.locality' : precision === 'offshore' ? 'tooltip.offshore' : 'tooltip.region'),
        points.reduce((sum, [x]) => sum + x, 0) / points.length, Math.max(...points.map(([, y]) => y)) + 44);
    }
    if (target || (current && !calm)) request();
  }
  function request() { if (!frame && !document.hidden) frame = requestAnimationFrame(draw); }
  document.addEventListener('visibilitychange', request);

  function show(step) {
    if (step === active && camera) return;
    active = step;
    const event = records.find(item => item.id === step);
    from = camera || overview();
    camera ||= from;
    target = event ? view(event) : overview();
    moved = performance.now();
    document.querySelectorAll('.step').forEach(element => element.classList.toggle('active', element.dataset.step === step));
    const past = event ? records.slice(0, records.indexOf(event) + 1) : step === 'outro' ? records : [];
    $('tally').innerHTML = past.length && event ? `<strong>${escape(site.long(past.at(-1).startDate))}</strong>
      <span>${escape(t('story.shipsSoFar', {n: past.length}))}</span><span>${escape(t('story.casualtiesSoFar', {n: past.filter(item => item.casualties).length}))}</span>` : '';
    const hash = event ? `#${event.id}` : '';
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    request();
  }

  function resize() {
    ratio = Math.min(2, devicePixelRatio || 1);
    W = innerWidth;
    H = canvas.parentElement.clientHeight;
    wide = W > 860;
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    if (camera && !target) {
      const event = records.find(item => item.id === active);
      camera = event ? view(event) : overview();
    }
    request();
  }
  resize();
  window.addEventListener('resize', resize);

  // The step crossing the reading line decides what the map shows.
  const linked = records.some(event => `#${event.id}` === location.hash) ? location.hash.slice(1) : '';
  const watcher = new IntersectionObserver(entries => {
    const entry = entries.filter(item => item.isIntersecting).at(-1);
    if (entry) show(entry.target.dataset.step);
  }, {rootMargin: '-55% 0px -44% 0px'});
  camera = overview();
  if (linked) document.getElementById(linked).scrollIntoView({block: 'center'});
  show(linked || 'intro');
  document.querySelectorAll('.step').forEach(element => watcher.observe(element));
  document.fonts?.ready.then(request);
}).catch(window.DRONE_SITE.fail);
