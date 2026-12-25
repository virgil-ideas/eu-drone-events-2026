#!/usr/bin/env node
'use strict';
// Bake drone-map-revamp/geo-outline.js: the coastlines and borders drawn in the
// PNG and video exports, the share cards and the social preview image. Those are
// canvases, so they cannot use the interactive map's OpenStreetMap tiles.
//
// Source: Natural Earth (public domain) through the world-atlas package. The
// outline changes only when this script does, so the result is committed and
// neither the site nor CI needs these packages. To bake it again:
//
//   npm install --prefix FOLDER world-atlas@2 topojson-client@3 topojson-simplify@3 d3-geo@3
//   node drone-map/scripts/build-geo-outline.js FOLDER
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');

const folder = process.argv[2];
if (!folder) {
  console.error('Usage: node drone-map/scripts/build-geo-outline.js FOLDER_WITH_NODE_MODULES');
  process.exit(1);
}
const load = createRequire(path.join(path.resolve(folder), 'package.json'));
const OUT = path.resolve(__dirname, '../../drone-map-revamp/geo-outline.js');

// Wider than any export can show: the full-year map is as tall as the EU, so a
// 16:9 frame reaches from the Atlantic to Central Asia. The clipped edges of the
// land therefore never come into view.
const EXTENT = [[-60, 26], [100, 74]];
// Exports zoom in only where records are, so only that area needs fine detail.
const DETAIL = [[5, 33], [42, 67]];
// Smallest triangle a vertex may span, in square degrees, inside and outside it.
const TOLERANCE = {detail: 0.0006, elsewhere: 0.02};
// Skip islets that would only be specks, except where records are.
const MIN_ISLAND = {detail: 0.002, elsewhere: 0.08};
const PRECISION = 100; // 0.01°, about 1 km.

async function main() {
  const atlas = JSON.parse(fs.readFileSync(load.resolve('world-atlas/countries-10m.json'), 'utf8'));
  const topojson = load('topojson-client');
  const {presimplify} = load('topojson-simplify');
  const {geoEquirectangular, geoStream} = await import(load.resolve('d3-geo'));

  const topology = presimplify(atlas);
  const countries = topology.objects.countries;
  const named = name => {
    const found = countries.geometries.find(geometry => geometry.properties.name === name);
    if (!found) throw new Error(`Natural Earth has no country named ${name}`);
    return found;
  };
  const polygonsOf = geometry => geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs;
  const holds = (arcs, [x, y]) => {
    const ring = topojson.feature(topology, {type: 'Polygon', arcs}).geometry.coordinates[0];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  };

  // Natural Earth draws who controls a territory. This register follows the
  // position of the EU and the UN: Crimea is Ukraine, and Cyprus is one country.
  const [russia, ukraine] = [named('Russia'), named('Ukraine')];
  const crimea = polygonsOf(russia).filter(arcs => holds(arcs, [34.1, 45.0]));
  if (crimea.length !== 1) throw new Error('Expected one Crimea polygon under Russia');
  const without = polygonsOf(russia).filter(arcs => arcs !== crimea[0]);
  Object.assign(russia, {type: 'MultiPolygon', arcs: without});
  Object.assign(ukraine, {type: 'MultiPolygon', arcs: [...polygonsOf(ukraine), ...crimea]});
  const absorb = (name, parts) => {
    const country = named(name), pieces = parts.map(named);
    Object.assign(country, {type: 'MultiPolygon', arcs: [country, ...pieces].flatMap(polygonsOf)});
    countries.geometries = countries.geometries.filter(geometry => !pieces.includes(geometry));
  };
  absorb('Cyprus', ['N. Cyprus', 'Cyprus U.N. Buffer Zone', 'Dhekelia', 'Akrotiri']);
  absorb('Kazakhstan', ['Baikonur']); // Leased, not a border.

  const within = ([x, y], [[x0, y0], [x1, y1]]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const zone = point => within(point, DETAIL) ? 'detail' : 'elsewhere';
  // Neighbours share arcs, so simplifying the arcs keeps borders and coasts joined.
  topology.arcs = topology.arcs.map(arc => arc
    .filter((point, i) => i === 0 || i === arc.length - 1 || point[2] >= TOLERANCE[zone(point)])
    .map(([x, y]) => [x, y]));

  // Plain degrees, with latitude pointing down. Going through a projection cuts
  // Russia at the 180° meridian; without that its outline crosses the whole map.
  const [[west, south], [east, north]] = EXTENT;
  const clip = geoEquirectangular().scale(180 / Math.PI).translate([0, 0]).precision(0)
    .clipExtent([[west, -north], [east, -south]]);
  const collect = geometry => {
    const lines = [];
    let line = null;
    const start = () => { line = []; };
    const end = () => { if (line?.length) lines.push(line); line = null; };
    geoStream(geometry, clip.stream({
      point: (x, y) => line.push([x, -y]), lineStart: start, lineEnd: end, polygonStart() {}, polygonEnd() {}, sphere() {}
    }));
    return lines;
  };

  const area = ring => Math.abs(ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length];
    return sum + x * ny - nx * y;
  }, 0) / 2);
  // First point, then steps from point to point, in hundredths of a degree.
  const encode = line => {
    const flat = [];
    let px = 0, py = 0;
    for (const [x, y] of line) {
      const qx = Math.round(x * PRECISION), qy = Math.round(y * PRECISION);
      if (flat.length && qx === px && qy === py) continue;
      flat.push(qx - px, qy - py);
      px = qx; py = qy;
    }
    return flat;
  };

  const land = collect(topojson.merge(topology, countries.geometries))
    .filter(ring => ring.length > 3 && area(ring) >= MIN_ISLAND[zone(ring[0])])
    .map(encode).filter(flat => flat.length >= 6);
  const borders = collect(topojson.mesh(topology, countries, (a, b) => a !== b))
    .map(encode).filter(flat => flat.length >= 4);

  const template = fs.readFileSync(OUT, 'utf8');
  const labels = template.match(/  labels: \[[\s\S]*?\n  \]/)[0];
  const rows = lines => lines.map(line => `    [${line.join(',')}]`).join(',\n');
  fs.writeFileSync(OUT, `'use strict';
// Land, country borders and map labels for every map drawn without tiles: the
// PNG and video exports, the share cards and the social preview (og/card.html).
// The outlines are baked by drone-map/scripts/build-geo-outline.js from Natural
// Earth (public domain); edit the script, not the numbers. Labels are kept by hand.
(() => {
const DRONE_GEO = {
  // Hundredths of a degree: a first longitude and latitude, then steps.
  land: [
${rows(land)}
  ],
  borders: [
${rows(borders)}
  ],
${labels},

  // The outlines as SVG path data, which <path> and Path2D both accept.
  // project(lat, lng) returns [x, y].
  paths(project) {
    const draw = (lines, close) => lines.map(line => {
      let lng = 0, lat = 0, path = '';
      for (let i = 0; i < line.length; i += 2) {
        lng += line[i];
        lat += line[i + 1];
        const [x, y] = project(lat / ${PRECISION}, lng / ${PRECISION});
        path += \`\${i ? 'L' : 'M'}\${x.toFixed(1)} \${y.toFixed(1)}\`;
      }
      return close ? \`\${path}Z\` : path;
    }).join('');
    return {land: draw(this.land, true), borders: draw(this.borders, false)};
  }
};
if (typeof module !== 'undefined' && module.exports) module.exports = DRONE_GEO;
else window.DRONE_GEO = DRONE_GEO;
})();
`);
  const points = lines => lines.reduce((sum, line) => sum + line.length / 2, 0);
  console.log(`${land.length} land rings (${points(land)} points), ${borders.length} borders (${points(borders)} points), ${Math.round(fs.statSync(OUT).size / 1024)} KB`);
}

main().catch(error => { console.error(error); process.exit(1); });
