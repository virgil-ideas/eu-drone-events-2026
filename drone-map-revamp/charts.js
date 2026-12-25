'use strict';
// Charts for "Charts & figures". Each builder returns a scene: shapes in a fixed
// coordinate space, laid out for one width. The page draws the scene as SVG; the
// PNG download draws the same scene onto a canvas, so the image matches the page
// and keeps the site's fonts. Share cards are drawn straight onto a canvas.
(() => {
  const FONT = '"DM Sans", system-ui, -apple-system, sans-serif';
  const DISPLAY = 'Manrope, "DM Sans", system-ui, sans-serif';
  const C = {
    ink: '#112228', muted: '#5a6d74', faint: '#8a9a9f', grid: '#e3e9eb', rule: '#cfd8db',
    empty: '#eef2f3', surface: '#ffffff', teal: '#1e827b', dim: '#b8c6ca',
    impact: '#c42b1c', quiet: '#6d9bcf',
    // Calendar steps for 1, 2, 3 and 4+ records a day (one hue, checked for contrast).
    ramp: ['#7fbdb6', '#479f97', '#1f7a74', '#0f514b']
  };
  const f = value => Math.round(value * 10) / 10;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  // Text width, measured with the page's fonts when a canvas exists (Node falls back).
  let measureContext = null;
  function measure(text, size = 12, weight = 400, family = FONT) {
    if (typeof document !== 'undefined') {
      measureContext ||= document.createElement('canvas').getContext('2d');
      measureContext.font = `${weight} ${size}px ${family}`;
      return measureContext.measureText(String(text)).width;
    }
    return String(text).length * size * 0.56;
  }

  function fit(text, size, weight, maxWidth) {
    text = String(text);
    if (measure(text, size, weight) <= maxWidth) return text;
    while (text.length > 1 && measure(`${text}…`, size, weight) > maxWidth) text = text.slice(0, -1);
    return `${text.trimEnd()}…`;
  }

  function wrap(text, size, weight, maxWidth, family = FONT) {
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, size, weight, family) > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }

  // Columns and bars: 4px rounded data end, square at the baseline.
  function columnPath(x, y, w, h, r = 4) {
    if (h <= 0 || w <= 0) return '';
    r = Math.min(r, h, w / 2);
    return `M${f(x)} ${f(y + h)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h)}Z`;
  }
  function barPath(x, y, w, h, r = 4) {
    if (h <= 0 || w <= 0) return '';
    r = Math.min(r, w, h / 2);
    return `M${f(x)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h - r)}Q${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)}H${f(x)}Z`;
  }
  function rectPath(x, y, w, h, r = 0) {
    if (!r) return `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;
    r = Math.min(r, w / 2, h / 2);
    return `M${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h - r)}Q${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)}H${f(x + r)}Q${f(x)} ${f(y + h)} ${f(x)} ${f(y + h - r)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}Z`;
  }

  const text = (x, y, value, options = {}) => ({type: 'text', x, y, text: String(value), size: 12, weight: 400, fill: C.ink, anchor: 'start', ...options});
  const hit = (x, y, w, h, tip, data = {}) => ({type: 'path', d: rectPath(x, y, w, h), fill: 'transparent', hit: true, tip, data});

  // ---- Builders -----------------------------------------------------------

  // Stacked columns, one per item. Every column total sits on its cap.
  function columns({width, height = 250, items, max, valueText = String}) {
    const top = 24, bottom = 38, side = 2;
    const plotH = height - top - bottom;
    const base = top + plotH;
    const band = (width - side * 2) / Math.max(1, items.length);
    const barW = Math.min(24, band * 0.62);
    const scale = plotH / Math.max(1, max ?? Math.max(...items.map(item => item.total)));
    const labelSize = band < 30 ? 10.5 : 11.5;
    const shapes = [{type: 'line', x1: 0, y1: f(base) + 0.5, x2: width, y2: f(base) + 0.5, stroke: C.rule, width: 1}];
    items.forEach((item, i) => {
      const x = side + band * i + (band - barW) / 2;
      let y = base;
      const drawn = item.segments.filter(segment => segment.value > 0);
      drawn.forEach((segment, j) => {
        const h = segment.value * scale;
        const gap = j ? 2 : 0;
        const isTop = j === drawn.length - 1;
        const d = isTop ? columnPath(x, y - h + gap, barW, h - gap) : rectPath(x, y - h + gap, barW, h - gap);
        if (h - gap > 0) shapes.push({type: 'path', d, fill: segment.color, opacity: item.dim ? 0.35 : 1});
        y -= h;
      });
      if (item.total) shapes.push(text(x + barW / 2, y - 7, valueText(item.total), {size: labelSize + 0.5, weight: 600, anchor: 'middle'}));
      const monthYear = /^(.*?) ('\d{2})$/.exec(item.label);
      const opts = {size: labelSize, fill: C.muted, anchor: 'middle'};
      if (monthYear && band < 53) {
        shapes.push(text(x + barW / 2, height - 21, fit(monthYear[1], labelSize, 400, Math.max(12, band - 2)), opts));
        shapes.push(text(x + barW / 2, height - 8, monthYear[2], opts));
      } else {
        shapes.push(text(x + barW / 2, height - 9, item.label, opts));
      }
      shapes.push(hit(side + band * i, 0, band, height, item.tip, item.data));
    });
    return {width, height, shapes};
  }

  // One small column chart per row, all on the same scale.
  function smallMultiples({width, rows, firstLabel, lastLabel, max, tipFor}) {
    const cols = width >= 820 ? 5 : width >= 600 ? 4 : width >= 400 ? 3 : 2;
    const gapX = width >= 600 ? 26 : 16, gapY = 22, cellH = 104;
    const cellW = (width - gapX * (cols - 1)) / cols;
    const scaleMax = Math.max(1, max ?? Math.max(...rows.flatMap(row => row.values)));
    const shapes = [];
    rows.forEach((row, index) => {
      const cx = (index % cols) * (cellW + gapX);
      const cy = Math.floor(index / cols) * (cellH + gapY);
      const totalWidth = measure(row.totalText, 16, 700);
      shapes.push(text(cx, cy + 15, fit(row.label, 12.5, 600, cellW - totalWidth - 8), {size: 12.5, weight: 600, fill: row.dim ? C.faint : C.ink}));
      shapes.push(text(cx + cellW, cy + 16, row.totalText, {size: 16, weight: 700, anchor: 'end', fill: row.dim ? C.faint : C.ink}));
      const plotTop = cy + 28, plotH = cellH - 28 - 20, base = plotTop + plotH;
      const band = cellW / row.values.length;
      const barW = Math.max(2, Math.min(10, band * 0.66));
      row.values.forEach((value, i) => {
        const h = value / scaleMax * plotH;
        const x = cx + band * i + (band - barW) / 2;
        if (value) shapes.push({type: 'path', d: columnPath(x, base - Math.max(h, 1.5), barW, Math.max(h, 1.5), 2), fill: row.dim ? C.dim : C.teal});
        shapes.push(hit(cx + band * i, plotTop - 4, band, plotH + 8, tipFor(row, i), row.data?.(i) || {}));
      });
      shapes.push({type: 'line', x1: f(cx), y1: f(base) + 0.5, x2: f(cx + cellW), y2: f(base) + 0.5, stroke: C.rule, width: 1});
      shapes.push(text(cx, base + 14, firstLabel, {size: 10.5, fill: C.faint}));
      shapes.push(text(cx + cellW, base + 14, lastLabel, {size: 10.5, fill: C.faint, anchor: 'end'}));
    });
    const rowCount = Math.ceil(rows.length / cols);
    return {width, height: rowCount * cellH + (rowCount - 1) * gapY, shapes};
  }

  // Ranked horizontal bars with the value at the tip. A dot beside a label links
  // it to the map's marker colour.
  function rankedBars({width, rows, max, color = C.teal}) {
    const rowH = 32, thickness = 14, dotSpace = rows.some(row => row.dot) ? 16 : 0;
    const longest = Math.max(...rows.map(row => measure(row.label, 13, 500)));
    const labelW = Math.min(width * 0.46, longest + dotSpace + 4);
    const valueW = Math.max(...rows.map(row => measure(row.valueText, 12.5, 600))) + 10;
    const x0 = labelW + 12, span = Math.max(40, width - x0 - valueW);
    const scaleMax = Math.max(1, max ?? Math.max(...rows.map(row => row.value)));
    const shapes = [];
    rows.forEach((row, i) => {
      const y = i * rowH + 4;
      const mid = y + rowH / 2;
      if (row.dot) shapes.push({type: 'circle', cx: 5, cy: mid, r: 4.5, fill: row.dot});
      shapes.push(text(dotSpace, mid + 4.5, fit(row.label, 13, 500, labelW - dotSpace), {size: 13, weight: 500}));
      const w = row.value / scaleMax * span;
      if (row.value) shapes.push({type: 'path', d: barPath(x0, mid - thickness / 2, Math.max(w, 2), thickness), fill: color});
      shapes.push(text(x0 + Math.max(w, 2) + 7, mid + 4.5, row.valueText, {size: 12.5, weight: 600}));
      shapes.push(hit(0, y, width, rowH, row.tip, row.data || {}));
    });
    return {width, height: rows.length * rowH + 8, shapes};
  }

  // A small calendar per month; each day shaded by its number of records.
  function calendar({width, days, monthLabel, tipFor}) {
    const months = [];
    for (const day of days) {
      const key = day.date.slice(0, 7);
      if (months.at(-1)?.key !== key) months.push({key, days: []});
      months.at(-1).days.push(day);
    }
    const cols = width >= 1000 ? 6 : width >= 700 ? 4 : width >= 470 ? 3 : 2;
    const gapM = width >= 700 ? 28 : 18;
    const blockW = (width - gapM * (cols - 1)) / cols;
    const step = Math.max(12, Math.min(25, Math.floor(blockW / 7)));
    const cell = step - 3;
    const blockH = 22 + step * 6;
    const shapes = [];
    months.forEach((month, index) => {
      const bx = (index % cols) * (blockW + gapM);
      const by = Math.floor(index / cols) * (blockH + 16);
      shapes.push(text(bx, by + 13, monthLabel(month.key), {size: 12.5, weight: 600}));
      const [year, number] = month.key.split('-').map(Number);
      const offset = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
      for (const day of month.days) {
        const position = offset + Number(day.date.slice(8)) - 1;
        const x = bx + (position % 7) * step;
        const y = by + 22 + Math.floor(position / 7) * step;
        const fill = day.n ? C.ramp[Math.min(day.n, 4) - 1] : C.empty;
        shapes.push({type: 'path', d: rectPath(x, y, cell, cell, 3), fill, hit: Boolean(day.n), tip: tipFor(day), data: day.n ? {day: day.date} : {}});
      }
    });
    const rowCount = Math.ceil(months.length / cols);
    return {width, height: rowCount * blockH + (rowCount - 1) * 16, shapes};
  }

  // One row per vessel along a shared date axis, oldest first, so a cluster of
  // incidents reads as a steep run of rows.
  function shipRows({width, items, start, end, ticks}) {
    const rowH = 27, top = 26;
    const nameW = Math.max(...items.map(item => measure(item.name, 12.5, 600)));
    const codeW = Math.max(...items.map(item => measure(item.code, 11, 600)));
    const labelW = Math.min(width * 0.42, nameW + codeW + 14);
    const x0 = labelW + 18, x1 = width - 54;
    const startTime = Date.parse(start), span = Math.max(1, Date.parse(end) - startTime);
    const x = date => x0 + (Date.parse(date) - startTime) / span * (x1 - x0);
    const bottom = top + 6 + items.length * rowH;
    const shapes = [];
    // Skip date ticks whose labels would touch the previous one on narrow screens.
    let lastRight = -Infinity;
    for (const tick of ticks) {
      const half = measure(tick.text, 11) / 2;
      if (x(tick.date) - half < lastRight + 10) continue;
      lastRight = x(tick.date) + half;
      shapes.push({type: 'line', x1: f(x(tick.date)) + 0.5, y1: top - 4, x2: f(x(tick.date)) + 0.5, y2: bottom, stroke: C.grid, width: 1});
      shapes.push(text(x(tick.date), 12, tick.text, {size: 11, fill: C.muted, anchor: 'middle'}));
    }
    items.forEach((item, i) => {
      const mid = top + 6 + i * rowH + rowH / 2;
      shapes.push(text(0, mid + 4.5, fit(item.name, 12.5, 600, labelW - codeW - 10), {size: 12.5, weight: 600}));
      shapes.push(text(labelW, mid + 4, item.code, {size: 11, weight: 600, fill: C.faint, anchor: 'end'}));
      const cx = x(item.date);
      if (item.casualties) shapes.push({type: 'circle', cx, cy: mid, r: 10.5, fill: C.surface, stroke: C.ink, width: 1.5});
      shapes.push({type: 'circle', cx, cy: mid, r: 8, fill: C.surface});
      shapes.push(item.confirmed
        ? {type: 'circle', cx, cy: mid, r: 6, fill: C.impact}
        : {type: 'circle', cx, cy: mid, r: 5, fill: C.surface, stroke: C.impact, width: 2});
      // Near the right edge the date moves to the other side of its dot.
      const flip = cx + 15 + measure(item.dateText, 11) > width;
      shapes.push(text(flip ? cx - 15 : cx + 15, mid + 4, item.dateText, {size: 11, fill: C.muted, anchor: flip ? 'end' : 'start'}));
      shapes.push(hit(0, mid - rowH / 2, width, rowH, item.tip, {event: item.id}));
    });
    return {width, height: bottom + 4, shapes};
  }

  // ---- Renderers ----------------------------------------------------------

  function shapeSVG(shape) {
    const data = Object.entries(shape.data || {}).map(([key, value]) => ` data-${key}="${esc(value)}"`).join('');
    const tip = shape.tip ? ` data-tip="${esc(shape.tip)}"` : '';
    const cls = shape.hit ? ' class="hit"' : '';
    if (shape.type === 'path') {
      return `<path d="${shape.d}" fill="${shape.fill || 'none'}"${shape.opacity != null && shape.opacity !== 1 ? ` opacity="${shape.opacity}"` : ''}${shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${shape.width || 1}"` : ''}${cls}${tip}${data}/>`;
    }
    if (shape.type === 'circle') {
      return `<circle cx="${f(shape.cx)}" cy="${f(shape.cy)}" r="${shape.r}" fill="${shape.fill || 'none'}"${shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${shape.width || 1}"` : ''}${cls}${tip}${data}/>`;
    }
    if (shape.type === 'line') {
      return `<line x1="${f(shape.x1)}" y1="${f(shape.y1)}" x2="${f(shape.x2)}" y2="${f(shape.y2)}" stroke="${shape.stroke}" stroke-width="${shape.width || 1}"/>`;
    }
    if (shape.type === 'text') {
      const anchor = shape.anchor === 'start' ? '' : ` text-anchor="${shape.anchor}"`;
      return `<text x="${f(shape.x)}" y="${f(shape.y)}" font-size="${shape.size}" font-weight="${shape.weight}" fill="${shape.fill}"${anchor}>${esc(shape.text)}</text>`;
    }
    if (shape.type === 'group') return `<g transform="translate(${f(shape.x)} ${f(shape.y)})">${shape.shapes.map(shapeSVG).join('')}</g>`;
    return '';
  }

  function toSVG(scene, label = '') {
    return `<svg viewBox="0 0 ${f(scene.width)} ${f(scene.height)}" width="${f(scene.width)}" height="${f(scene.height)}" role="img" aria-label="${esc(label)}" font-family='${FONT}'>${scene.shapes.map(shapeSVG).join('')}</svg>`;
  }

  function drawShape(ctx, shape) {
    if (shape.hit && shape.fill === 'transparent') return;
    ctx.save();
    if (shape.opacity != null) ctx.globalAlpha = shape.opacity;
    if (shape.type === 'path') {
      const path = new Path2D(shape.d);
      if (shape.fill && shape.fill !== 'none') { ctx.fillStyle = shape.fill; ctx.fill(path); }
      if (shape.stroke) { ctx.strokeStyle = shape.stroke; ctx.lineWidth = shape.width || 1; ctx.stroke(path); }
    } else if (shape.type === 'circle') {
      ctx.beginPath();
      ctx.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
      if (shape.fill && shape.fill !== 'none') { ctx.fillStyle = shape.fill; ctx.fill(); }
      if (shape.stroke) { ctx.strokeStyle = shape.stroke; ctx.lineWidth = shape.width || 1; ctx.stroke(); }
    } else if (shape.type === 'line') {
      ctx.beginPath();
      ctx.moveTo(shape.x1, shape.y1);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.width || 1;
      ctx.stroke();
    } else if (shape.type === 'text') {
      ctx.font = `${shape.weight} ${shape.size}px ${shape.family || FONT}`;
      ctx.fillStyle = shape.fill;
      ctx.textAlign = shape.anchor === 'middle' ? 'center' : shape.anchor === 'end' ? 'right' : 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(shape.text, shape.x, shape.y);
    } else if (shape.type === 'group') {
      ctx.translate(shape.x, shape.y);
      shape.shapes.forEach(child => drawShape(ctx, child));
    }
    ctx.restore();
  }

  async function fontsReady() {
    if (typeof document === 'undefined' || !document.fonts) return;
    await Promise.all(['400 16px "DM Sans"', '500 16px "DM Sans"', '600 16px "DM Sans"', '700 16px "DM Sans"', '800 64px Manrope']
      .map(font => document.fonts.load(font).catch(() => [])));
  }

  // A chart as a stand-alone image: title, takeaway, legend, chart, notes and credit.
  async function chartImage(scene, {title, subtitle = '', legend = [], legendTitle = '', notes = [], credit = ''}, scale = 2) {
    await fontsReady();
    const pad = 48, inner = scene.width;
    const titleLines = wrap(title, 30, 700, inner);
    const subtitleLines = subtitle ? wrap(subtitle, 17, 400, inner) : [];
    const noteLines = notes.flatMap(note => wrap(note, 13, 400, inner));
    // Legend entries flow onto more rows when a language needs the room.
    const legendRows = [];
    if (legend.length) {
      let x = legendTitle ? measure(legendTitle, 14) + 18 : 0;
      legendRows.push([]);
      for (const item of legend) {
        const width = 18 + measure(item.label, 14);
        if (legendRows.at(-1).length && x + width > inner) { legendRows.push([]); x = 0; }
        legendRows.at(-1).push({item, x});
        x += width + 22;
      }
    }
    const header = 6 + titleLines.length * 36 + (subtitleLines.length ? 8 + subtitleLines.length * 24 : 0) + (legendRows.length ? 12 + legendRows.length * 24 : 0) + 22;
    const footer = 22 + noteLines.length * 19 + 34;
    const width = inner + pad * 2, height = pad + header + scene.height + footer + pad - 28;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = C.surface;
    ctx.fillRect(0, 0, width, height);
    let y = pad + 26;
    for (const line of titleLines) { drawShape(ctx, text(pad, y, line, {size: 30, weight: 700})); y += 36; }
    if (subtitleLines.length) {
      y += 4;
      for (const line of subtitleLines) { drawShape(ctx, text(pad, y, line, {size: 17, fill: C.muted})); y += 24; }
    }
    if (legend.length) {
      y += 14;
      if (legendTitle) drawShape(ctx, text(pad, y, legendTitle, {size: 14, fill: C.muted}));
      for (const row of legendRows) {
        for (const {item, x} of row) {
          drawLegendKey(ctx, item, pad + x, y - 5);
          drawShape(ctx, text(pad + x + 18, y, item.label, {size: 14, fill: C.ink}));
        }
        y += 24;
      }
    }
    y = pad + header;
    drawShape(ctx, {type: 'group', x: pad, y, shapes: scene.shapes});
    y += scene.height + 30;
    for (const line of noteLines) { drawShape(ctx, text(pad, y, line, {size: 13, fill: C.muted})); y += 19; }
    y += 14;
    drawShape(ctx, {type: 'line', x1: pad, y1: y - 22, x2: pad + inner, y2: y - 22, stroke: C.grid, width: 1});
    drawShape(ctx, text(pad, y, credit, {size: 14, weight: 600}));
    return canvas;
  }

  function drawLegendKey(ctx, item, x, cy) {
    if (item.kind === 'ring') drawShape(ctx, {type: 'circle', cx: x + 6, cy, r: 5, fill: C.surface, stroke: item.color, width: 2});
    else if (item.kind === 'halo') {
      drawShape(ctx, {type: 'circle', cx: x + 6, cy, r: 7, fill: C.surface, stroke: C.ink, width: 1.5});
      drawShape(ctx, {type: 'circle', cx: x + 6, cy, r: 4, fill: item.color});
    } else if (item.kind === 'dot') drawShape(ctx, {type: 'circle', cx: x + 6, cy, r: 5.5, fill: item.color});
    else drawShape(ctx, {type: 'path', d: rectPath(x, cy - 6, 12, 12, 3), fill: item.color});
  }

  // The area a drawn map covers: the records with some room around them. The room
  // stops at the edge of the region the register covers, but a record never does.
  function mapBounds(positions, padLat, padLng) {
    const lats = positions.map(position => position.lat), lngs = positions.map(position => position.lng);
    const south = Math.min(...lats), north = Math.max(...lats), west = Math.min(...lngs), east = Math.max(...lngs);
    return {
      minLat: Math.min(south - 0.6, Math.max(34, south - padLat)), maxLat: Math.max(north + 0.6, Math.min(66, north + padLat)),
      minLng: Math.min(west - 1, Math.max(8, west - padLng)), maxLng: Math.max(east + 1, Math.min(38, east + padLng))
    };
  }

  // ---- Share cards --------------------------------------------------------

  const CARD = {bg: '#112228', panel: '#17303a', line: '#2c4a53', text: '#ffffff', soft: '#d2e1e4', muted: '#8fa9af', teal: '#9cd0cb', coral: '#ff8b7e', quiet: '#6d9bcf', bar: '#335560'};
  const CARD_SIZES = {square: [1080, 1080], story: [1080, 1920]};

  function cardText(ctx, value, x, y, {size, weight = 400, color = CARD.text, align = 'left', family = FONT, spacing = 0}) {
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    ctx.fillText(value, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  function drawBrand(ctx, x, y, label) {
    ctx.save();
    ctx.strokeStyle = CARD.teal;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x + 22, y, 15, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 22, y - 21); ctx.lineTo(x + 22, y + 21); ctx.moveTo(x + 1, y); ctx.lineTo(x + 43, y); ctx.stroke();
    ctx.fillStyle = CARD.coral;
    ctx.beginPath(); ctx.arc(x + 22, y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    cardText(ctx, label, x + 62, y + 10, {size: 30, weight: 700, spacing: 0.5});
  }

  // The land fades out towards the edges of its box, so the map sits on the card
  // without a frame.
  function drawCardLand(ctx, {land, borders}, box) {
    const layer = document.createElement('canvas');
    layer.width = box.w;
    layer.height = box.h;
    const c = layer.getContext('2d');
    c.translate(-box.x, -box.y);
    const landPath = new Path2D(land);
    c.lineJoin = 'round';
    c.fillStyle = '#1c3741';
    c.fill(landPath, 'evenodd');
    c.strokeStyle = '#35545d';
    c.lineWidth = 1.2;
    c.stroke(new Path2D(borders));
    c.strokeStyle = '#4d7079';
    c.lineWidth = 1.4;
    c.stroke(landPath);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'destination-in';
    for (const [x, y, share] of [[box.w, 0, 0.16], [0, box.h, 0.08]]) {
      const fade = c.createLinearGradient(0, 0, x, y);
      fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      fade.addColorStop(share, '#000');
      fade.addColorStop(1 - share, '#000');
      fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      c.fillStyle = fade;
      c.fillRect(0, 0, box.w, box.h);
    }
    ctx.drawImage(layer, box.x, box.y);
  }

  function drawCardMap(ctx, map, box) {
    const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    const {bounds} = map;
    const spanX = (bounds.maxLng - bounds.minLng) * Math.PI / 180;
    const spanY = mercY(bounds.maxLat) - mercY(bounds.minLat);
    const scale = Math.min(box.w / spanX, box.h / spanY);
    const ox = box.x + (box.w - spanX * scale) / 2, oy = box.y + (box.h - spanY * scale) / 2;
    const project = (lat, lng) => [ox + (lng - bounds.minLng) * Math.PI / 180 * scale, oy + (mercY(bounds.maxLat) - mercY(lat)) * scale];
    drawCardLand(ctx, map.outline.paths(project), box);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    // Country names only: sea names collide with the coastal markers at card size.
    for (const label of map.labels.filter(item => !item.sea)) {
      const [lx, py] = project(label.lat, label.lng);
      const half = (measure(label.text, 14, 600) + label.text.length * 1.5) / 2;
      const px = Math.min(box.x + box.w - half - 4, Math.max(box.x + half + 4, lx));
      cardText(ctx, label.text, px, py, {size: 14, weight: 600, color: '#6f8d95', align: 'center', spacing: 1.5});
    }
    for (const point of map.points.filter(p => !p.hot)) {
      const [px, py] = project(point.lat, point.lng);
      ctx.fillStyle = 'rgba(156, 208, 203, 0.28)';
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
    }
    const hot = map.points.filter(p => p.hot);
    const radius = Math.max(3.5, Math.min(7, scale / 260));
    ctx.fillStyle = 'rgba(255, 139, 126, 0.16)';
    for (const point of hot) {
      const [px, py] = project(point.lat, point.lng);
      ctx.beginPath(); ctx.arc(px, py, radius * 2.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = CARD.coral;
    for (const point of hot) {
      const [px, py] = project(point.lat, point.lng);
      ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawCardColumns(ctx, months, box) {
    const max = Math.max(1, ...months.map(month => month.value));
    const band = box.w / months.length;
    const barW = Math.min(46, band * 0.62);
    // Month names share one size that keeps the longest inside its column, and
    // turn into initials once that is too small to read. The year sits below.
    const sizeFor = key => Math.min(20, 20 * (band - 8) / Math.max(1, ...months.map(month => measure(month[key], 20, 700))));
    const key = sizeFor('label') < 14 ? 'initial' : 'label';
    const labelSize = sizeFor(key);
    const valueSize = Math.min(24, 24 * (band - 6) / Math.max(1, ...months.map(month => measure(month.valueText, 24, 700))));
    months.forEach((month, i) => {
      const h = month.value / max * (box.h - 88);
      const x = box.x + band * i + (band - barW) / 2;
      const base = box.y + box.h - 58;
      ctx.fillStyle = month.highlight ? CARD.coral : CARD.bar;
      if (h > 0) ctx.fill(new Path2D(columnPath(x, base - Math.max(h, 3), barW, Math.max(h, 3), 6)));
      if (month.highlight && month.value) cardText(ctx, month.valueText, x + barW / 2, base - Math.max(h, 3) - 12, {size: valueSize, weight: 700, color: CARD.text, align: 'center'});
      cardText(ctx, month[key], x + barW / 2, box.y + box.h - 26, {size: labelSize, weight: month.highlight ? 700 : 500, color: month.highlight ? CARD.text : CARD.muted, align: 'center'});
      if (month.year) cardText(ctx, month.year, x + barW / 2, box.y + box.h, {size: 18, weight: 500, color: CARD.muted, align: 'center'});
    });
  }

  function drawWrapped(ctx, value, x, y, maxWidth, lineHeight, maxLines, style) {
    let lines = wrap(value, style.size, style.weight, maxWidth, style.family);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = fit(`${lines[maxLines - 1]}…`, style.size, style.weight, maxWidth).replace(/……$/, '…');
    }
    lines.forEach((line, i) => cardText(ctx, line, x, y + i * lineHeight, style));
    return lines.length;
  }

  // A share card in the visitor's language: one number, the months around it,
  // a map of the records it counts and the credit line.
  async function drawShareCard(canvas, model) {
    await fontsReady();
    const [W, H] = CARD_SIZES[model.format] || CARD_SIZES.square;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const story = model.format === 'story';
    const pad = 80;
    ctx.fillStyle = CARD.bg;
    ctx.fillRect(0, 0, W, H);
    drawBrand(ctx, pad, pad + 22, model.brand);
    // On the square card the map starts beside this line, so a long one shrinks.
    const eyebrowFit = Math.min(1, (story ? W - pad * 2 : 470) / (measure(model.eyebrow, 27, 700) + model.eyebrow.length * 3));
    cardText(ctx, model.eyebrow, pad, pad + 128, {size: 27 * eyebrowFit, weight: 700, color: CARD.teal, spacing: 3 * eyebrowFit});

    // The number shrinks to fit its column; the map takes what the text leaves.
    const valueMax = story ? W - pad * 2 : 470;
    const valueSize = Math.min(story ? 300 : 250, (story ? 300 : 250) * valueMax / Math.max(1, measure(model.value, story ? 300 : 250, 800, DISPLAY) - 30));
    const valueY = story ? 520 : 430;
    cardText(ctx, model.value, pad - 8, valueY, {size: valueSize, weight: 800, color: CARD.coral, family: DISPLAY, spacing: -10});
    const textW = story ? W - pad * 2 : 470;
    let y = valueY + 70;
    y += drawWrapped(ctx, model.label, pad, y, textW, 50, 2, {size: 42, weight: 600, color: CARD.text}) * 50 + 6;
    if (model.detail) y += drawWrapped(ctx, model.detail, pad, y, textW, 38, 2, {size: 28, weight: 500, color: CARD.muted}) * 38;

    const footY = H - (story ? 70 : pad);
    const chartBox = story ? {x: pad, y: 1480, w: W - pad * 2, h: 206} : {x: pad, y: 660, w: W - pad * 2, h: 200};
    const mapTop = story ? Math.max(720, y + 20) : 150;
    const mapBox = story ? {x: pad - 30, y: mapTop, w: W - pad * 2 + 60, h: chartBox.y - 40 - mapTop} : {x: 560, y: 150, w: 470, h: 520};
    drawCardMap(ctx, model.map, mapBox);
    drawCardColumns(ctx, model.months, chartBox);

    // Outcome split on one line, smaller type when a language needs the room.
    const parts = model.breakdown.flatMap(item => [[item.label, 500, CARD.soft, 10], [item.valueText, 700, CARD.text, 40]]);
    const natural = parts.reduce((sum, [value, weight, , gap]) => sum + measure(value, 26, weight) + gap, -40);
    const breakdownSize = Math.min(26, 26 * (W - pad * 2) / natural);
    const breakdownY = story ? 1730 : 906;
    let x = pad;
    for (const [value, weight, color, gap] of parts) {
      cardText(ctx, value, x, breakdownY, {size: breakdownSize, weight, color});
      x += measure(value, breakdownSize, weight) + gap * breakdownSize / 26;
    }
    ctx.strokeStyle = CARD.line;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(pad, footY - 50); ctx.lineTo(W - pad, footY - 50); ctx.stroke();
    cardText(ctx, model.credit, pad, footY, {size: 27, weight: 700, color: CARD.text});
    cardText(ctx, model.dataNote, W - pad, footY, {size: 23, weight: 500, color: CARD.muted, align: 'right'});
    if (story && model.honesty) cardText(ctx, fit(model.honesty, 22, 500, W - pad * 2), pad, footY - 78, {size: 22, weight: 500, color: CARD.muted});
    return canvas;
  }

  // A card for one record: headline, the full TL;DR, what kind of record it is and an
  // approximate map. Long texts shrink; nothing is cut.
  async function drawRecordCard(canvas, model) {
    await fontsReady();
    const [W, H] = CARD_SIZES[model.format] || CARD_SIZES.square;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const story = model.format === 'story';
    const pad = 76, room = W - pad * 2;
    const top = story ? 190 : pad, foot = H - (story ? 200 : 66);
    ctx.fillStyle = CARD.bg;
    ctx.fillRect(0, 0, W, H);

    const textTop = top + (story ? 150 : 128);
    const minMap = story ? 560 : 250;
    const layout = scale => {
      const headline = {size: (story ? 66 : 54) * scale, weight: 800, family: DISPLAY};
      const body = {size: (story ? 36 : 29) * scale, weight: 400};
      const status = {size: (story ? 30 : 25) * scale, weight: 600};
      const lines = {
        headline: wrap(model.headline, headline.size, headline.weight, room, DISPLAY),
        body: wrap(model.text, body.size, body.weight, room),
        status: model.status ? wrap(model.status, status.size, status.weight, room - 24) : []
      };
      const height = lines.headline.length * headline.size * 1.16 + 34 * scale + 40
        + lines.body.length * body.size * 1.42 + (lines.status.length ? lines.status.length * status.size * 1.36 + 34 * scale : 0);
      return {scale, headline, body, status, lines, height};
    };
    let fitted = layout(1);
    const limit = foot - 60 - minMap - textTop;
    while (fitted.height > limit && fitted.scale > 0.45) fitted = layout(fitted.scale - 0.03);

    // The map takes what the text leaves and runs to the card's edges.
    const mapTop = Math.round(textTop + fitted.height + 6);
    const box = {x: 0, y: mapTop, w: W, h: Math.round(foot - 58 - mapTop)};
    drawRecordMap(ctx, model.map, box, model.category.color, model.place);

    drawBrand(ctx, pad, top + 22, model.brand);
    const eyebrowFit = Math.min(1, room / (measure(model.eyebrow, 25, 700) + model.eyebrow.length * 2.5));
    cardText(ctx, model.eyebrow, pad, top + 98, {size: 25 * eyebrowFit, weight: 700, color: CARD.teal, spacing: 2.5 * eyebrowFit});
    let y = textTop + fitted.headline.size * 0.86;
    for (const line of fitted.lines.headline) {
      cardText(ctx, line, pad, y, {...fitted.headline, color: CARD.text, spacing: -0.5});
      y += fitted.headline.size * 1.16;
    }
    y += 10 * fitted.scale;
    let x = pad;
    ctx.fillStyle = model.category.color;
    ctx.beginPath(); ctx.arc(x + 9, y - 8, 9, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
    const tags = [model.category.label, ...model.flags].join('  ·  ');
    cardText(ctx, tags, x + 30, y, {size: Math.min(25, 25 * (room - 30) / measure(tags, 25, 700)), weight: 700, color: CARD.text});
    y += 24 * fitted.scale + fitted.body.size * 1.2;
    for (const line of fitted.lines.body) { cardText(ctx, line, pad, y, {...fitted.body, color: CARD.soft}); y += fitted.body.size * 1.42; }
    if (fitted.lines.status.length) {
      const statusTop = y - fitted.body.size * 0.7;
      y += 4 * fitted.scale + fitted.status.size * 0.45;
      for (const line of fitted.lines.status) { cardText(ctx, line, pad + 24, y, {...fitted.status, color: CARD.text}); y += fitted.status.size * 1.36; }
      ctx.fillStyle = model.category.color;
      ctx.fillRect(pad, statusTop + 6 * fitted.scale, 6, y - statusTop - fitted.status.size * 1.1);
    }

    ctx.strokeStyle = CARD.line;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(pad, foot - 44); ctx.lineTo(W - pad, foot - 44); ctx.stroke();
    cardText(ctx, model.credit, pad, foot, {size: 27, weight: 700, color: CARD.text});
    cardText(ctx, model.meta, W - pad, foot, {size: 23, weight: 500, color: CARD.muted, align: 'right'});
    return canvas;
  }

  function drawRecordMap(ctx, map, box, color, place) {
    const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    const {bounds} = map;
    const spanX = (bounds.maxLng - bounds.minLng) * Math.PI / 180, spanY = mercY(bounds.maxLat) - mercY(bounds.minLat);
    const scale = Math.min(box.w / spanX, box.h / spanY);
    const ox = box.x + (box.w - spanX * scale) / 2, oy = box.y + (box.h - spanY * scale) / 2;
    const project = (lat, lng) => [ox + (lng - bounds.minLng) * Math.PI / 180 * scale, oy + (mercY(bounds.maxLat) - mercY(lat)) * scale];
    drawCardLand(ctx, map.outline.paths(project), box);
    // The pin's own label goes under it, or above it when the map ends there. Country
    // and sea names that would touch the pin or its label are left out.
    const [ax, ay] = project(map.points[0].lat, map.points[0].lng);
    const reach = (map.points[0].region ? 62 : 30) + 12;
    const width = measure(place, 21, 600) + 28;
    const left = Math.max(56, Math.min(box.w - 56 - width, ax - width / 2));
    const top = ay + reach + 40 < box.y + box.h ? ay + reach : ay - reach - 36;
    const hits = (x0, y0, x1, y1) => (x1 > left - 8 && x0 < left + width + 8 && y1 > top - 8 && y0 < top + 44)
      || map.points.some(point => { const [px, py] = project(point.lat, point.lng); return x1 > px - reach && x0 < px + reach && y1 > py - reach && y0 < py + reach; });
    for (const label of map.labels) {
      const [x, y] = project(label.lat, label.lng);
      const half = (measure(label.text, 19, 600) + label.text.length * 2) / 2;
      if (hits(x - half, y - 18, x + half, y + 6)) continue;
      if (x - half < 30 || x + half > box.w - 30 || y < box.y + 40 || y > box.y + box.h - 30) continue;
      cardText(ctx, label.text, x, y, {size: 19, weight: 600, color: label.sea ? '#4f7f92' : '#7d9aa2', align: 'center', spacing: 2});
    }
    for (const {lat, lng, region} of map.points) {
      const [x, y] = project(lat, lng);
      // A wide dashed ring where only the region is known, a tight halo elsewhere.
      ctx.beginPath(); ctx.arc(x, y, region ? 62 : 30, 0, Math.PI * 2);
      ctx.fillStyle = `${color}38`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = 2;
      ctx.setLineDash(region ? [8, 8] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(17, 34, 40, 0.86)';
    ctx.fill(new Path2D(rectPath(left, top, width, 36, 18)));
    cardText(ctx, place, left + width / 2, top + 25, {size: 21, weight: 600, color: CARD.soft, align: 'center'});
  }

  const api = {C, CARD, CARD_SIZES, measure, fit, wrap, columns, smallMultiples, rankedBars, calendar, shipRows,
    mapBounds, toSVG, drawShape, chartImage, drawCardColumns, drawShareCard, drawRecordCard, fontsReady, columnPath, barPath, rectPath};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DRONE_CHARTS = api;
})();
