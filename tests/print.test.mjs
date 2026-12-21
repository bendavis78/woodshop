// Print layouts: each part found by shape in the as-printed file, printed in that pose with the rings of its place in
// the log; parts that share an object of that file export as one object.
import test from 'node:test';
import assert from 'node:assert/strict';
import {box, kumiko} from './helpers.mjs';
import {analyse} from '../app/js/tasks.js';
import {pack, viewFromWorld} from '../app/js/layout.js';
import {genLog, PDEF, rhoAt, bandOf} from '../app/js/log.js';
import {matchPrint, rigidMatch} from '../app/js/mesh.js';
import {inv4, m4, xf} from '../app/js/mat.js';
import {buildPart, exportProject, loadManifold, EXPORT_DEF} from '../app/js/export.js';

const L = genLog(PDEF), k = .5;
const moved = (p, M) => { const v = new Float32Array(p.v.length); for (let j = 0; j < v.length; j += 3) v.set(xf(M, [p.v[j], p.v[j+1], p.v[j+2]]), j); return {v, f: p.f}; };
// a turn of `deg` about the unit axis a, then a shift
function turn(a, deg, t) { const r = deg*Math.PI/180, c = Math.cos(r), s = Math.sin(r), C = 1 - c, [x, y, z] = a;
  return [c + x*x*C, x*y*C - z*s, x*z*C + y*s, t[0], y*x*C + z*s, c + y*y*C, y*z*C - x*s, t[1], z*x*C - y*s, z*y*C + x*s, c + z*z*C, t[2], 0, 0, 0, 1]; }

// how far the furthest vertex of a is from the nearest vertex of b
const landing = (a, b) => { const G = new Map(), key = q => q.map(Math.round).join();
  for (let j = 0; j < b.v.length; j += 3) { const kk = key([b.v[j], b.v[j+1], b.v[j+2]]); (G.get(kk) || G.set(kk, []).get(kk)).push(j); }
  let w = 0; for (let j = 0; j < a.v.length; j += 3) { const p = [a.v[j], a.v[j+1], a.v[j+2]], c = p.map(Math.round); let d = Infinity;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const q of G.get([c[0]+x, c[1]+y, c[2]+z].join()) || [])
      d = Math.min(d, Math.hypot(b.v[q]-p[0], b.v[q+1]-p[1], b.v[q+2]-p[2]));
    w = Math.max(w, d); } return w; };

test('match: every kumiko part is found, turned and moved, and mirror images are not', () => {
  const parts = kumiko(), Ms = parts.map((_, i) => turn([.6, -.48, .64], 40*i + 17, [100 + 10*i, -30, 7*i]));
  const bodies = parts.map((p, i) => ({...moved(p, Ms[i]), obj: 9 - i})).reverse();
  const t0 = performance.now(), m = matchPrint(parts, bodies);
  console.log('kumiko match', (performance.now() - t0).toFixed(0), 'ms');
  // twins (the long panels) may swap: each part must land on the body it was matched to, each body used once
  assert.equal(new Set(m.map(x => x?.obj)).size, parts.length);
  m.forEach((x, i) => { assert.ok(x, parts[i].name); const d = landing(moved(parts[i], x.M), bodies[x.obj - 4]);
    assert.ok(d < .02, `${parts[i].name}: off by ${d}`); });
  const mir = moved(parts[0], [-1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  assert.equal(rigidMatch(parts[0], mir), null);
});

test('match: a part with two equal inertia axes (a square bar) still lands on its copy', () => {
  const bar = box([0, 0, 0], [10, 10, 60]), M = turn([0, 0, 1], 33, [5, 5, 0]);
  const x = rigidMatch(bar, moved(bar, M)); assert.ok(x);
  // it is symmetric, so any of its turns may be picked: every corner must land on a corner of the copy
  const d = landing(moved(bar, x), moved(bar, M)); assert.ok(d < .02, `corner off by ${d}`);
});

test('print pose: the part prints flipped, with the rings of where it sits in the log', async () => {
  const MF = await loadManifold(), parts = [{name: 'slab', ...box([0,0,0], [80,40,6])}]; analyse(parts);
  const pl = pack(parts, k, L)[0], V = viewFromWorld(parts[0], pl);
  const same = buildPart(parts, 0, pl, k, L, [], EXPORT_DEF, MF, {M: V, obj: 0}), plain = buildPart(parts, 0, pl, k, L, [], EXPORT_DEF, MF);
  assert.deepEqual(same.mods.map(m => m.f.length), plain.mods.map(m => m.f.length));
  // upside down for printing: the face that was down in the log is the top now (exact bands: merging reshapes thin ones)
  const P = turn([1, 0, 0], 180, [0, 0, 0]), b = buildPart(parts, 0, pl, k, L, [], {...EXPORT_DEF, merge: false}, MF, {M: P, obj: 0});
  const top = b.mods.find(m => m.name === 'grain top'); assert.ok(top);
  const back = m4(V, inv4(P));   // print -> log
  let n = 0, early = 0;
  for (let t = 0; t < top.f.length; t += 3) {
    const c = [0, 1, 2].map(j => (top.v[3*top.f[t]+j] + top.v[3*top.f[t+1]+j] + top.v[3*top.f[t+2]+j])/3);
    if (Math.abs(c[2] - .3) > 1e-3) continue;   // the skin's upper face: OUT above the print's top (z = 0 after the flip)
    const x = xf(back, [c[0], c[1], 0]); n++; if (bandOf(L, rhoAt(L, x[1]/k, x[2]/k, x[0]/k)) % 2 === 1) early++;
  }
  assert.ok(n > 20 && early/n > .95, `${early} of ${n} top skin triangles over earlywood of the log face`);
});

test('parts in one object of the print layout export as one object, apart ones as their own', async () => {
  const parts = [{name: 'a', ...box([0,0,0], [20,20,10])}, {name: 'b', ...box([30,0,0], [50,20,10])}, {name: 'c', ...box([0,40,0], [20,60,10])}]; analyse(parts);
  const place = pack(parts, k, L), I = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const prints = [{M: I, obj: 3}, {M: turn([1,0,0], 180, [0, 0, 10]), obj: 3}, null];
  const {files} = await exportProject(parts, place, k, PDEF, {}, parts.map(() => EXPORT_DEF), null, 'prusa', prints);
  const json = JSON.parse(new TextDecoder().decode(files['Metadata/PrusaSlicer3_project.json']));
  assert.deepEqual(json.objects.map(o => o.volumes.filter(v => v.type === 'ModelPart').length), [2, 1]);
  assert.match(new TextDecoder().decode(files['3D/3dmodel.model']), /name="a \+ b"/);
});
