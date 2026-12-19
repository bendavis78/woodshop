// Run: node --test tests/   (from the repo root)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {splitShells, partAxes} from '../app/js/mesh.js';
import {box, cube, kumiko} from './helpers.mjs';

const merge = parts => { let nv = 0, nf = 0; for (const p of parts) { nv += p.v.length; nf += p.f.length; }
  const v = new Float32Array(nv), f = new Uint32Array(nf); let ov = 0, of = 0;
  for (const p of parts) { v.set(p.v, ov); for (let i = 0; i < p.f.length; i++) f[of+i] = p.f[i] + ov/3; ov += p.v.length; of += p.f.length; }
  return [v, f]; };

test('the kumiko box, fused into one mesh, splits back into its six parts', () => {
  assert.equal(splitShells(...merge(kumiko())).length, 6);
});
test('bodies that share faces (flush cubes in one STL) still split apart', () => {
  const S = splitShells(...merge([cube([0,0,0], 30), cube([30,0,0], 30), cube([60,0,0], 30), cube([30,0,30], 30)]));
  assert.equal(S.length, 4); assert.ok(S.every(s => s.f.length === 36));
});
test('a turned part gets its own box axes', () => {
  const p = box([0,0,0], [100,20,5], 30), A = partAxes(p.v, p.f), e = A.map(a => a.ext).sort((a, b) => a - b);
  assert.ok(Math.abs(e[2] - 100) < .5 && Math.abs(e[1] - 20) < .5 && Math.abs(e[0] - 5) < .5, e.join(','));
});
