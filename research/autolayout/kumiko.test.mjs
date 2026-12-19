// Run: node --test tests/   (from the repo root)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sampleParts, handLayout} from './sample.js';
import {analyse, layoutTask} from './tasks.js';
import {report, GDEF} from './layout.js';
import {splitShells} from './mesh.js';
import {genLog, PDEF} from '../../app/js/log.js';

const meta = JSON.parse(fs.readFileSync(new URL('../../app/meta.json', import.meta.url)));
const b = Buffer.from(fs.readFileSync(new URL('../../app/parts.b64.txt', import.meta.url), 'utf8'), 'base64');
const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const load = () => sampleParts(meta, buf);

test('one fused-file mesh splits back into the six parts', () => {
  const parts = load(); let nv = 0, nf = 0; for (const p of parts) { nv += p.v.length; nf += p.f.length; }
  const v = new Float32Array(nv), f = new Uint32Array(nf); let ov = 0, of = 0;
  for (const p of parts) { v.set(p.v, ov); for (let i = 0; i < p.f.length; i++) f[of+i] = p.f[i] + ov/3; ov += p.v.length; of += p.f.length; }
  assert.equal(splitShells(v, f).length, 6);
});

test('auto layout vs the hand layout', () => {
  const parts = load(), auto = analyse(parts), L = genLog(PDEF);
  const res = layoutTask(parts, auto, {}, {...GDEF}, PDEF);
  const g = {...GDEF, ...res.g}, A = report(parts, res.layout, g, L);
  const h = handLayout(meta, parts), H = report(parts, h.layout, h.g, L);
  const row = (n, R) => `${n.padEnd(5)} score ${String(R.score).padStart(3)}  cost ${R.cost.toFixed(3)}  slabs ${R.slabs}  wraps ${R.wraps}/${R.corners.length}  matched ${R.matched.length}  outside ${R.outside}  pith ${R.pith}`;
  console.log(row('auto', A)); console.log(row('hand', H));
  console.log('auto chains', res.layout.chains.map(c => c.map(i => parts[i].name).join('→')), 'matched', JSON.stringify(res.layout.matched), `${res.ms.toFixed(0)} ms`);
  console.log('orient', res.ori.map((o, i) => `${parts[i].name}: n ${'xyz'[o.nAxis]}${o.nSign > 0 ? '+' : '-'} grain ${'xyz'[o.uAxis]}`).join(' | '));
  parts.forEach((p, i) => { const a = A.per[i], hh = H.per[i];
    console.log(p.name.padEnd(10), 'slab', res.layout.place[i].slab, `r ${(g.pith + res.layout.slabs[res.layout.place[i].slab].off).toFixed(1)}`, `arch ${a.arch.toFixed(1)}/${hh.arch.toFixed(1)}`, `dv ${a.dv.toFixed(1)}/${hh.dv.toFixed(1)}`, `pith ${a.pith.toFixed(1)}/${hh.pith.toFixed(1)}`, `cost ${a.cost.toFixed(2)}/${hh.cost.toFixed(2)}`); });
  console.log('hand corners', H.corners.map(c => `${parts[c.a].name}-${parts[c.b].name} ${c.off.toFixed(1)}mm`).join(', '));
  console.log('auto corners', A.corners.map(c => `${parts[c.a].name}-${parts[c.b].name} ${c.off.toFixed(1)}mm`).join(', '));
  assert.equal(A.outside, 0); assert.equal(A.pith, 0);
  assert.ok(A.wraps >= 2, 'at least two wrapped corners');
  assert.ok(A.matched.length >= 2, 'front/back and the two ends sequence-matched');
});
