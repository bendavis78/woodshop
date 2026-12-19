// Layouts for assemblies other than the sample: they must not crash, keep parts in the log and off the pith,
// and say so when something cannot fit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyse, layoutTask} from './tasks.js';
import {report, GDEF} from './layout.js';
import {genLog, PDEF} from '../../app/js/log.js';

function box([x0, y0, z0], [x1, y1, z1], rot = 0) {   // a closed box mesh, optionally turned about z (degrees)
  const c = Math.cos(rot*Math.PI/180), s = Math.sin(rot*Math.PI/180), cx = (x0+x1)/2, cy = (y0+y1)/2, V = [];
  for (let i = 0; i < 8; i++) { const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? z1 : z0;
    V.push(cx + (x-cx)*c - (y-cy)*s, cy + (x-cx)*s + (y-cy)*c, z); }
  const F = [0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,1,4, 1,5,4, 2,6,3, 3,6,7, 0,4,2, 2,4,6, 1,3,5, 3,7,5];
  return {v: new Float32Array(V), f: new Uint32Array(F)};
}
const L = genLog(PDEF);
function run(parts, g = {}) {
  parts.forEach((p, i) => p.name ||= `p${i}`);
  const auto = analyse(parts), r = layoutTask(parts, auto, {}, {...GDEF, ...g}, PDEF);
  return {r, R: report(parts, r.layout, {...GDEF, ...g, ...r.g}, L)};
}

test('bookcase: sides, top, bottom, shelves and a back', () => {
  const T = 4, W = 90, D = 40, H = 120, P = [];
  P.push(box([0,0,0],[T,D,H]), box([W-T,0,0],[W,D,H]), box([T,0,H-T],[W-T,D,H]), box([T,0,0],[W-T,D,T]));
  for (const z of [40, 80]) P.push(box([T,2,z],[W-T,D,z+T]));
  P.push(box([T,D-2,T],[W-T,D,H-T]));
  const {r, R} = run(P);
  console.log('bookcase', {score: R.score, slabs: R.slabs, wraps: R.wraps, matched: R.matched.length, chains: r.layout.chains, ms: Math.round(r.ms)});
  assert.equal(R.outside, 0); assert.equal(R.pith, 0); assert.ok(R.wraps >= 1);
});

test('a turned part gets its own box axes', () => {
  const p = box([0,0,0],[100,30,5], 30), parts = [p];
  analyse(parts); const long = Math.max(...p.axes.map(a => a.ext));
  assert.ok(Math.abs(long - 100) < .5, `long side ${long}`);
  const {R} = run([box([0,0,0],[100,30,5], 30)]); assert.equal(R.outside, 0);
});

test('forty small blocks fill both sides of the pith', () => {
  const P = []; for (let i = 0; i < 40; i++) P.push(box([i*30, 0, 0], [i*30 + 25 + (i % 5), 18, 6]));
  const {r, R} = run(P);
  console.log('blocks', {score: R.score, slabs: R.slabs, outside: R.outside, pith: R.pith, ms: Math.round(r.ms)});
  assert.equal(R.outside, 0); assert.equal(R.pith, 0);
});

test('a part longer than the log is reported', () => {
  const {r} = run([box([0,0,0],[400,40,5])]);
  assert.ok(r.layout.warn.some(w => /long/.test(w)), r.layout.warn.join());
});

const cube = (o, s) => box(o, o.map(x => x + s));
test('separate cubes: top shows, grain lies down, each its own piece', () => {
  const P = [cube([0,0,0], 30), cube([50,0,0], 30), cube([100,0,0], 30)], {r, R} = run(P);
  assert.equal(R.outside, 0); assert.equal(R.pith, 0); assert.deepEqual(r.layout.groups, []);
  for (const i of [0,1,2]) { const F = r.layout.place[i].F; assert.ok(F.n[2] > .99, 'top up'); assert.ok(Math.abs(F.u[2]) < .01, 'grain level'); }
});
test('cubes touching in a row are cut as one block, figure running across the joints', () => {
  const P = [cube([0,0,0], 30), cube([30,0,0], 30), cube([60,0,0], 30)], {r, R} = run(P);
  assert.deepEqual(r.layout.groups.map(g => [...g].sort()), [[0,1,2]]);
  const pl = [0,1,2].map(i => r.layout.place[i]);
  assert.ok(pl.every(p => p.slab === pl[0].slab && Math.abs(p.n) < .01 && pl[0].F.n[2] > .99));
  const us = pl.map(p => p.u).sort((a, b) => a - b); assert.ok(Math.abs(us[1] - us[0] - 30) < .01 && Math.abs(us[2] - us[1] - 30) < .01, 'no gaps');
  assert.equal(R.outside, 0); assert.equal(R.pith, 0);
});
test('stacked cubes are cut as one column', () => {
  const {r, R} = run([cube([0,0,0], 30), cube([0,0,30], 30), cube([0,0,60], 30)]);
  assert.equal(r.layout.groups.length, 1); assert.equal(R.outside, 0); assert.equal(R.pith, 0);
});
test('mixed cube sizes, and one too big for the log', () => {
  const {R} = run([cube([0,0,0], 30), cube([50,0,0], 50), cube([120,0,0], 80)]); assert.equal(R.outside, 0); assert.equal(R.pith, 0);
  const {r} = run([cube([0,0,0], 150)]); assert.ok(r.layout.warn.some(w => /raise the scale/.test(w)));
});

import {splitShells} from './mesh.js';
test('bodies that share faces (flush cubes in one STL) still split apart', () => {
  const C = [cube([0,0,0], 30), cube([30,0,0], 30), cube([60,0,0], 30), cube([30,0,30], 30)];
  const v = new Float32Array(C.length*24), f = new Uint32Array(C.length*36);
  C.forEach((c, k) => { v.set(c.v, k*24); for (let i = 0; i < 36; i++) f[k*36 + i] = c.f[i] + k*8; });
  const S = splitShells(v, f); assert.equal(S.length, 4); assert.ok(S.every(s => s.f.length === 36));
});
