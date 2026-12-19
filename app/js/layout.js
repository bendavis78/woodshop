// Where the parts sit in the log: packing, placement maths and checks. No aesthetic choices are made here: the
// packer only fits the parts in as little room as it can, apart from each other and inside the log; the user
// arranges them from there.
//
// The view frame is the log's, in mm: axis 0 along the log, 1 across, 2 up. A part's placement is {Q, t}:
// x_view = Q·(x_world − c) + t, with Q a rotation (row-major 3×3) and c the centre of the part's box.
import {inv4, m4, xf} from './mat.js';
import {rhoAt, LOGR, LOGH} from './log.js';

export const SCALE = .5;                 // mm per log unit by default: a log 200 mm across
export const GAP = 1, MARGIN = 1.5;      // mm between packed parts; mm kept inside the bark

// view <- log units: view = k·(z, x, y) of the log
export const viewFromLog = k => [0,0,k,0, k,0,0,0, 0,k,0,0, 0,0,0,1];
export const boxCentre = p => [0,1,2].map(q => p.axes.reduce((s, a) => s + a.d[q]*(a.min + a.max)/2, 0));
export function viewFromWorld(p, pl) {
  const Q = pl.Q, c = boxCentre(p), t = [0,1,2].map(j => pl.t[j] - (Q[3*j]*c[0] + Q[3*j+1]*c[1] + Q[3*j+2]*c[2]));
  return [Q[0],Q[1],Q[2],t[0], Q[3],Q[4],Q[5],t[1], Q[6],Q[7],Q[8],t[2], 0,0,0,1];
}
// world <- log units, what the renderer wants
export const placement = (p, pl, k) => inv4(m4(inv4(viewFromLog(k)), viewFromWorld(p, pl)));

// the part's box in the view frame: centre, unit axes (view directions of its box axes) and half extents
export function obb(p, pl) {
  const Q = pl.Q, ax = p.axes.map(a => [0,1,2].map(j => Q[3*j]*a.d[0] + Q[3*j+1]*a.d[1] + Q[3*j+2]*a.d[2]));
  return {c: pl.t, ax, h: p.axes.map(a => a.ext/2)};
}
export function obbBounds(b) {
  const r = [0,1,2].map(j => b.ax.reduce((s, a, k) => s + Math.abs(a[j])*b.h[k], 0));
  return {lo: b.c.map((x, j) => x - r[j]), hi: b.c.map((x, j) => x + r[j])};
}
// separating axis test; boxes closer than eps apart (or touching) don't count
export function obbOverlap(A, B, eps = .05) {
  const d = [0,1,2].map(j => B.c[j] - A.c[j]), dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cr = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const axes = [...A.ax, ...B.ax]; for (const a of A.ax) for (const b of B.ax) { const c = cr(a, b); if (Math.hypot(...c) > 1e-6) axes.push(c); }
  for (const L of axes) { const l = Math.hypot(...L), n = L.map(x => x/l);
    const ra = A.ax.reduce((s, a, k) => s + Math.abs(dot(a, n))*A.h[k], 0), rb = B.ax.reduce((s, a, k) => s + Math.abs(dot(a, n))*B.h[k], 0);
    if (Math.abs(dot(d, n)) >= ra + rb - eps) return false; }
  return true;
}

const inLog = (L, k, p) => { const x = p[1]/k, y = p[2]/k, z = p[0]/k;
  return Math.abs(z) <= LOGH - MARGIN/k && rhoAt(L, x, y, z) <= LOGR - MARGIN/k; };
// a box (lo corner, size) is in the log if its corners, edge middles and face middles are (the log is near convex)
function boxInLog(L, k, lo, s) {
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) {
    if (a === 1 && b === 1 && c === 1) continue;
    if (!inLog(L, k, [lo[0] + s[0]*a/2, lo[1] + s[1]*b/2, lo[2] + s[2]*c/2])) return false; }
  return true;
}

// the six ways to lay a box along the view axes, as indices into its sides longest first: perm[j] is the side
// along view axis j. Lying flat with its longest side along the log comes first, so it wins ties.
const PERMS = [[0,1,2],[1,0,2],[0,2,1],[2,0,1],[1,2,0],[2,1,0]];
function rotFor(p, axes) {   // axes[j] = the part's box axis along view axis j
  const Q = []; for (let j = 0; j < 3; j++) Q.push(...p.axes[axes[j]].d);
  const det = Q[0]*(Q[4]*Q[8]-Q[5]*Q[7]) - Q[1]*(Q[3]*Q[8]-Q[5]*Q[6]) + Q[2]*(Q[3]*Q[7]-Q[4]*Q[6]);
  if (det < 0) for (let q = 6; q < 9; q++) Q[q] = -Q[q];
  return Q;
}

// Pack the parts as boxes, biggest first, each touching an earlier box face to face, never overlapping one, and
// inside the log if it can be. Where it goes depends on the strategy:
//   balanced: the packed block's longest side as short as it can be, then its middle side, then its shortest
//             (sides compared longest first, to the half mm), then least volume;
//   compact:  least volume;
//   flat:     every part lying flat (thinnest side up), all in one layer, then least volume.
// Ties go to the spot nearest the middle of the log.
export const STRATEGIES = ['balanced', 'compact', 'flat'];
const sides = (lo, hi) => [0,1,2].map(j => Math.round(2*(hi[j] - lo[j]))/2).sort((a, b) => b - a);
const cmpKey = (a, b) => { for (let q = 0; q < a.length; q++) if (Math.abs(a[q] - b[q]) > 1e-6) return a[q] - b[q]; return 0; };
// Greedy, so it runs a few times (different orders, the first part laid each way) and keeps the tightest result.
export function pack(parts, k, L, how = 'balanced') {
  const ids = parts.map((_, i) => i), ext = i => parts[i].axes.map(a => a.ext).sort((a, b) => b - a);
  const orders = [(a, b) => vol(parts[b]) - vol(parts[a]), (a, b) => ext(b)[0] - ext(a)[0], (a, b) => ext(b)[0]*ext(b)[1] - ext(a)[0]*ext(a)[1]]
    .map(f => [...ids].sort((a, b) => f(a, b) || a - b));
  const firsts = how === 'flat' ? [0, 1] : parts.length > 150 ? [0] : [0, 1, 2, 3, 4, 5];
  let best = null;
  for (const order of orders) for (const f0 of firsts) {
    const r = packOnce(parts, k, L, order, f0, how);
    if (!best || cmpKey(r.key, best.key) < 0) best = r; }
  return settle(parts, best.place, k, L);
}
// Turn the packed block as a whole, like a board: longest side along the log, thinnest up, centred; the first way
// round that keeps as many parts in the log as before wins.
function settle(parts, place, k, L) {
  const B = parts.map((p, i) => obbBounds(obb(p, place[i]))), lo = [0,1,2].map(j => Math.min(...B.map(b => b.lo[j]))), hi = [0,1,2].map(j => Math.max(...B.map(b => b.hi[j])));
  const size = hi.map((x, j) => x - lo[j]), c = lo.map((x, j) => (x + hi[j])/2), byLen = [0,1,2].sort((a, b) => size[b] - size[a]);
  const fits = pl => pl.filter((q, i) => { const b = obbBounds(obb(parts[i], q)); return boxInLog(L, k, b.lo, b.hi.map((x, j) => x - b.lo[j])); }).length;
  const n0 = fits(place);
  for (const perm of PERMS) { const ax = perm.map(j => byLen[j]), R = [0,0,0, 0,0,0, 0,0,0];   // view axis j <- block axis ax[j]
    ax.forEach((a, j) => R[3*j + a] = 1);
    const det = R[0]*(R[4]*R[8]-R[5]*R[7]) - R[1]*(R[3]*R[8]-R[5]*R[6]) + R[2]*(R[3]*R[7]-R[4]*R[6]); if (det < 0) for (let q = 6; q < 9; q++) R[q] = -R[q];
    const pl = place.map(q => ({Q: mul3(R, q.Q), t: app3(R, q.t.map((x, j) => x - c[j]))}));
    if (fits(pl) >= n0) return pl; }
  return place;
}
function packOnce(parts, k, L, order, first, how) {
  const flat = how === 'flat', score = (sd, v) => how === 'balanced' ? [...sd, v] : [v];
  let nOut = 0;
  const boxes = [], out = new Array(parts.length), lo0 = [Infinity, Infinity, Infinity], hi0 = [-Infinity, -Infinity, -Infinity];
  for (const i of order) {
    const p = parts[i], ext = p.axes.map(a => a.ext), byLen = [0,1,2].sort((a, b) => ext[b] - ext[a]);
    const perms = PERMS.map(q => q.map(j => byLen[j]));
    const cand = [];
    for (let pi = 0; pi < (flat ? 2 : 6); pi++) { const s = perms[pi].map(a => ext[a]);
      if (!boxes.length) { if (pi === first) cand.push({pi, s, lo: s.map(x => -x/2)}); continue; }
      for (const B of boxes) for (let a = 0; a < (flat ? 2 : 3); a++) for (const side of [-1, 1]) {
        const o = [0,1,2].filter(j => j !== a), base = side > 0 ? B.hi[a] + GAP : B.lo[a] - GAP - s[a];
        for (const al0 of [0, 1]) for (const al1 of [0, 1]) { if (flat && al1) continue;   // one layer: bottoms level
          const lo = [0,0,0]; lo[a] = base;
          lo[o[0]] = al0 ? B.hi[o[0]] - s[o[0]] : B.lo[o[0]]; lo[o[1]] = al1 ? B.hi[o[1]] - s[o[1]] : B.lo[o[1]];
          cand.push({pi, s, lo}); } } }
    const key = cand.map(c => { const lo = [0,0,0], hi = [0,0,0]; let d = 0;
      for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo0[j], c.lo[j]); hi[j] = Math.max(hi0[j], c.lo[j] + c.s[j]); d += (c.lo[j] + c.s[j]/2)**2; }
      const sd = sides(lo, hi); return [...score(sd, sd[0]*sd[1]*sd[2]), d + c.pi*1e-3]; });
    const free = c => boxes.every(B => [0,1,2].some(j => c.lo[j] >= B.hi[j] + GAP - 1e-6 || c.lo[j] + c.s[j] <= B.lo[j] - GAP + 1e-6));
    const idx = Uint32Array.from(cand, (_, q) => q).sort((a, b) => cmpKey(key[a], key[b]));
    let best = null;
    for (const c of idx) { const C = cand[c]; if (free(C) && boxInLog(L, k, C.lo, C.s)) { best = C; break; } }   // inside the log if it can be
    if (!best) { nOut++; for (const c of idx) if (free(cand[c])) { best = cand[c]; break; } }
    const hi = best.lo.map((x, j) => x + best.s[j]); boxes.push({lo: best.lo, hi});
    for (let j = 0; j < 3; j++) { lo0[j] = Math.min(lo0[j], best.lo[j]); hi0[j] = Math.max(hi0[j], hi[j]); }
    out[i] = {Q: rotFor(p, perms[best.pi]), t: best.lo.map((x, j) => x + best.s[j]/2)};
  }
  const sd = sides(lo0, hi0); return {place: out, key: [nOut, ...score(sd, sd[0]*sd[1]*sd[2])]};
}
const vol = p => p.axes.reduce((v, a) => v*a.ext, 1);

// What is wrong with a placement: how far each part sticks out of the log (mm) and which parts it overlaps.
export function check(parts, place, k, L) {
  const B = parts.map((p, i) => obb(p, place[i])), bb = B.map(obbBounds);
  return parts.map((p, i) => {
    const M = viewFromWorld(p, place[i]), n = p.v.length/3, st = Math.max(1, Math.floor(n/400));
    let over = 0;
    for (let q = 0; q < n; q += st) { const x = xf(M, [p.v[3*q], p.v[3*q+1], p.v[3*q+2]]);
      over = Math.max(over, (rhoAt(L, x[1]/k, x[2]/k, x[0]/k) - LOGR)*k, Math.abs(x[0]) - LOGH*k); }
    const hits = [];
    for (let j = 0; j < parts.length; j++) if (j !== i && [0,1,2].every(q => bb[i].lo[q] < bb[j].hi[q] && bb[j].lo[q] < bb[i].hi[q]) && obbOverlap(B[i], B[j])) hits.push(j);
    return {over: Math.max(over, 0), hits};
  });
}

// a turn of `deg` about view axis `ax`; quarter turns are exact
export function axisRot(ax, deg) {
  const r = deg*Math.PI/180, c = Math.cos(r), s = Math.sin(r), a = (ax + 1) % 3, b = (ax + 2) % 3, R = [0,0,0, 0,0,0, 0,0,0];
  R[4*ax] = 1; R[3*a+a] = c; R[3*a+b] = -s; R[3*b+a] = s; R[3*b+b] = c;
  return R.map(x => Math.abs(x) < 1e-12 ? 0 : Math.abs(Math.abs(x) - 1) < 1e-12 ? Math.sign(x) : x);
}
export const mul3 = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C.push(A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j]); return C; };
export const app3 = (A, v) => [0,1,2].map(i => A[3*i]*v[0] + A[3*i+1]*v[1] + A[3*i+2]*v[2]);
