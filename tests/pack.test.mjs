// Packing: parts apart, inside the log, in little room; and the placement maths it hands the renderer.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyse} from '../app/js/tasks.js';
import {pack, check, placement, viewFromWorld, obb, obbBounds, SCALE, axisRot, mul3} from '../app/js/layout.js';
import {genLog, PDEF} from '../app/js/log.js';
import {inv4, m4, xf} from '../app/js/mat.js';
import {box, cube, kumiko} from './helpers.mjs';

const L = genLog(PDEF);
function run(parts, k = SCALE, how) {
  analyse(parts); const t0 = performance.now(), place = pack(parts, k, L, how), ms = performance.now() - t0, C = check(parts, place, k, L);
  const bb = parts.map((p, i) => obbBounds(obb(p, place[i]))), lo = [0,1,2].map(j => Math.min(...bb.map(b => b.lo[j]))), hi = [0,1,2].map(j => Math.max(...bb.map(b => b.hi[j])));
  const vol = (hi[0]-lo[0])*(hi[1]-lo[1])*(hi[2]-lo[2]), parts_ = parts.reduce((s, p) => s + p.axes.reduce((v, a) => v*a.ext, 1), 0);
  return {place, C, ms, fill: parts_/vol, size: hi.map((x, j) => x - lo[j])};
}
const ok = ({C}) => { assert.ok(C.every(c => c.hits.length === 0), 'overlap'); assert.ok(C.every(c => c.over === 0), 'outside: ' + C.map(c => c.over.toFixed(1))); };

test('kumiko box: six parts apart, inside the log, tightly', () => {
  const r = run(kumiko()); ok(r);
  console.log('kumiko', {fill: r.fill.toFixed(2), size: r.size.map(x => x.toFixed(0)).join('×'), ms: r.ms.toFixed(0)});
  assert.ok(r.fill > .5, `fill ${r.fill}`);
});
test('three cubes, touching or not, come apart', () => {
  for (const P of [[cube([0,0,0], 30), cube([50,0,0], 30), cube([100,0,0], 30)], [cube([0,0,0], 30), cube([30,0,0], 30), cube([60,0,0], 30)]]) {
    const b = run(P); ok(b); assert.deepEqual(b.size.map(Math.round).sort((x, y) => y - x), [61, 61, 30], 'balanced: an L');
    const c = run(P, SCALE, 'compact'); ok(c); assert.ok(c.fill > .95, `compact: a row, fill ${c.fill}`); }
});
test('strategies on the kumiko box: balanced stacks, compact and flat lie in one layer on a big log', () => {
  const thin = r => Math.min(...r.size);
  const b = run(kumiko(), .8), c = run(kumiko(), .8, 'compact'), f = run(kumiko(), .8, 'flat');
  ok(b); ok(c); ok(f); console.log('strategies', {balanced: b.size.map(Math.round), compact: c.size.map(Math.round), flat: f.size.map(Math.round)});
  assert.ok(Math.max(...b.size) < Math.max(...c.size), 'balanced keeps the longest side short');
  assert.ok(thin(f) < 5, 'flat: one layer');
});
test('forty blocks', () => {
  const P = []; for (let i = 0; i < 40; i++) P.push(box([i*20, 0, 0], [i*20 + 8 + (i % 5)*3, 12, 6 + (i % 3)*2]));
  const r = run(P); ok(r); console.log('blocks', {fill: r.fill.toFixed(2), ms: r.ms.toFixed(0)}); assert.ok(r.fill > .5);
});
test('a part longer than the log diameter lies along it', () => {
  const r = run([box([0,0,0], [6, 240, 40])]); ok(r);
  assert.ok(Math.abs(r.place[0].Q[1]) > .99, 'its long side runs along the log');
});
test('a part too big for the log is still placed, and reported', () => {
  const r = run([cube([0,0,0], 250)]); assert.ok(r.C[0].over > 0);
});
test('placement: world <- log matches the view frame', () => {
  const P = [box([0,0,0], [50,20,5], 17)]; analyse(P); const k = .7;
  const pl = {Q: mul3(axisRot(2, 30), axisRot(0, 90)), t: [5, -3, 12]}, W = placement(P[0], pl, k), V = viewFromWorld(P[0], pl);
  const x = [10, 4, 2], viaLog = xf(inv4(W), x).map(v => v*k), viaView = xf(V, x);
  assert.ok(Math.abs(viaLog[2] - viaView[0]) < 1e-6 && Math.abs(viaLog[0] - viaView[1]) < 1e-6 && Math.abs(viaLog[1] - viaView[2]) < 1e-6);
  void m4;
});
