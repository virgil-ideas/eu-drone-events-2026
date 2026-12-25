'use strict';
// The outline behind the PNG and video exports, share cards and social preview.
const test = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../geo-outline.js');

// Absolute [lng, lat] points of a baked line.
const decode = line => {
  const points = [];
  let lng = 0, lat = 0;
  for (let i = 0; i < line.length; i += 2) points.push([(lng += line[i]) / 100, (lat += line[i + 1]) / 100]);
  return points;
};
const rings = geo.land.map(decode);
const onLand = (lat, lng) => rings.reduce((inside, ring) => {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > lat) !== (by > lat) && lng < (bx - ax) * (lat - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}, false);

test('land and sea are where they should be', () => {
  for (const label of geo.labels) assert.equal(onLand(label.lat, label.lng), !label.sea, label.country || label.key);
  const places = {Stockholm: [59.4, 17.9], Bucharest: [44.4, 26.1], Vilnius: [54.7, 25.3], Crete: [35.2, 24.9], Gotland: [57.4, 18.5], Copenhagen: [55.6, 12.3], Rovaniemi: [66.5, 25.7], Lapland: [68.5, 26], Iceland: [64.9, -18.6]};
  for (const [name, [lat, lng]] of Object.entries(places)) assert.ok(onLand(lat, lng), name);
  const waters = {'Gulf of Finland': [59.8, 25.5], 'off Sulina': [45.1, 30.2], 'Aegean Sea': [38.8, 25.0], 'Gulf of Bothnia': [62.5, 19.8], 'Norwegian Sea': [68, 5], 'Barents Sea': [71.5, 38]};
  for (const [name, [lat, lng]] of Object.entries(waters)) assert.ok(!onLand(lat, lng), name);
});

test('no border separates Crimea from Ukraine or divides Cyprus', () => {
  const inBox = ([lng, lat], [west, south, east, north]) => lng > west && lng < east && lat > south && lat < north;
  const points = geo.borders.flatMap(decode);
  assert.ok(onLand(45.0, 34.1) && onLand(46.15, 33.7), 'Crimea and the Perekop isthmus are drawn');
  assert.deepEqual(points.filter(point => inBox(point, [32.3, 44.3, 36.3, 46.4])), []);
  assert.deepEqual(points.filter(point => inBox(point, [32.2, 34.4, 34.7, 35.8])), []);
});

test('the outline reaches past the widest export frame', () => {
  const lngs = rings.flat().map(point => point[0]);
  // A 1280 px frame of the full 34–66° N range spans about 132° of longitude.
  assert.ok(Math.min(...lngs) <= -55 && Math.max(...lngs) >= 95);
});

test('no stray line crosses the map', () => {
  // Only the clipped edges, which stay out of frame, may run straight for long.
  for (const ring of [...rings, ...geo.borders.map(decode)]) {
    ring.slice(1).forEach(([lng, lat], i) => {
      const [fromLng, fromLat] = ring[i];
      const edge = [lng, fromLng].every(value => value <= -60 || value >= 100) || [lat, fromLat].every(value => value <= 26 || value >= 74);
      assert.ok(edge || Math.hypot(lng - fromLng, lat - fromLat) < 8, `${fromLng},${fromLat} to ${lng},${lat}`);
    });
  }
});

test('paths are valid SVG path data for any projection', () => {
  const {land, borders} = geo.paths((lat, lng) => [lng * 10, -lat * 10]);
  assert.match(land, /^(M-?[\d.]+ -?[\d.]+(L-?[\d.]+ -?[\d.]+)+Z)+$/);
  assert.match(borders, /^(M-?[\d.]+ -?[\d.]+(L-?[\d.]+ -?[\d.]+)+)+$/);
});
