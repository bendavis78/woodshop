// The sample assembly: the kumiko box from go-board, with the layout that was tuned by hand there.
// meta.json parts carry M (board frame -> world, rows), plank (slab index) and an optional own pith height vp.
import {GDEF} from './layout.js';

export function sampleParts(meta, buf) {
  return meta.parts.map(p => ({name: NAMES[p.name] || p.name, key: p.name,
    v: new Float32Array(buf.slice(p.voff, p.voff + p.nv*12)), f: new Uint32Array(buf.slice(p.foff, p.foff + p.nt*12))}));
}
const NAMES = {front: 'Front', endR: 'Right end', back: 'Back', endL: 'Left end', lid: 'Lid', bottom: 'Bottom'};

// The hand layout in this app's terms: slabs at pith + plank × spacing, each part's frame and spot on its slab.
export function handLayout(meta, parts) {
  const d = meta.defaults, g = {...GDEF, scale: d.scale, pith: d.pith, pitch: d.pitch, yaw: d.yaw, roll: d.roll, slide: d.slide, vp: d.vp};
  const planks = [...new Set(meta.parts.map(p => p.plank))].sort((a, b) => a - b);
  const layout = {slabs: planks.map(k => ({off: k*d.spacing, thk: d.spacing - GDEF.kerf})), place: {}, pith: d.pith, chains: [], matched: [], warn: []};
  meta.parts.forEach((mp, i) => {
    const M = mp.M, col = c => [M[0][c], M[1][c], M[2][c]], t = col(3), [u, v, n] = [col(0), col(1), col(2)];
    const P = parts[i].v, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let j = 0; j < P.length; j += 3) { const x = [P[j]-t[0], P[j+1]-t[1], P[j+2]-t[2]];
      [u, v, n].forEach((a, k) => { const s = a[0]*x[0] + a[1]*x[1] + a[2]*x[2]; lo[k] = Math.min(lo[k], s); hi[k] = Math.max(hi[k], s); }); }
    const o = [0,1,2].map(k => t[k] + u[k]*lo[0] + v[k]*lo[1] + n[k]*hi[2]);
    const axOf = a => { const A = parts[i].axes; let b = 0; for (let k = 1; k < 3; k++) if (Math.abs(dotp(A[k].d, a)) > Math.abs(dotp(A[b].d, a))) b = k; return [b, Math.sign(dotp(A[b].d, a))]; };
    const [un, us] = axOf(u), [vn, vs] = axOf(v), [nn, ns] = axOf(n);
    const F = {o, u, v, n, L: hi[0]-lo[0], W: hi[1]-lo[1], T: hi[2]-lo[2], ax: {u: un, v: vn, n: nn}, sg: {u: us, v: vs, n: ns}};
    const slab = planks.indexOf(mp.plank);
    layout.slabs[slab].off = mp.plank*d.spacing + hi[2];
    layout.place[i] = {slab, u: lo[0], v: lo[1] + d.vp - (mp.vp ?? d.vp), F};
  });
  return {layout, g};
}
const dotp = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
