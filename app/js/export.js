// Export: each part in its print pose (the log's up is the print's up, unless a print layout gives the part another
// pose: the rings still come from where it sits in the log) with thin modifier skins on its earlywood,
// fuzzy skin on the earlywood of its free sides (sunk by the fuzz thickness), written as a PrusaSlicer 3 or an OrcaSlicer project.
//
// Everything works on the part's surface: the mesh is refined (long edges, edges where the rings bend, edges that
// cross a contact boundary), each triangle is cut along the band boundaries (exact isolines of the same field the
// preview draws), and each group of earlywood pieces is thickened into a closed skin: on top faces straight down
// (the face's own band outline, so every top layer gets the same pattern), elsewhere along the surface normal.
//
// A face that touches another part in the assembly (within CONTACT mm) is a joint: no fuzz, no recess. So is a
// face the user excluded (whole original triangles).
import {genLog, rhoAt, bandOf, LOGR, LOGH} from './log.js';
import {viewFromWorld} from './layout.js';

export const EXPORT_DEF = {finish: 'lines', fuzz: .22, pdist: .8, faces: 'outside', merge: true};
// merge: on level top faces, bands narrower than MERGE mm (earlywood or latewood) join their neighbours. The slicer
// fills each band on its own, and one too thin for a line (or for whole concentric loops) is left as a gap.
export const MERGE = .9;
// which free sides get fuzzy skin. outside: a side is an outside edge when, looking straight out from it (level, in the
// print pose), nothing of its own part is in the way; walls facing another wall (grooves, slots, holes) stay smooth.
export const FACES = {outside: 'Outside edges', all: 'All free sides', none: 'None'};
// does this part get fuzzy skin at all?
export const fuzzOn = o => o.faces !== 'none' && o.fuzz > 0;
// what the top surfaces of the earlywood get (latewood keeps the object's 45° lines)
export const FINISHES = {lines: ['Crossed lines', {}], hilbert: ['Hilbert curve', {top_fill_pattern: 'hilbertcurve'}],
  concentric: ['Concentric', {top_fill_pattern: 'concentric'}], none: ['None', null]};   // none: no ring pattern
const DEPTH = .6, OUT = .3, CONTACT = .4, EMAX = 3, EMINC = .25, TOL = .02, TOPZ = .95;

const MANIFOLD = 'https://cdn.jsdelivr.net/npm/manifold-3d@4.0.0/manifold.js';
let MF = null;
export async function loadManifold() {
  if (MF) return MF;
  const url = globalThis.process?.versions?.node ? 'manifold-3d' : MANIFOLD;
  const w = await (await import(url)).default(); w.setup(); return MF = w;
}

// ---------- contact: points within CONTACT mm of another part (assembly frame) ----------
export function contactTest(parts, i) {
  const G = 4, cells = new Map(), T = [], me = parts[i].box ?? box(parts[i].v), pad = CONTACT + 1e-3;
  const key = (x, y, z) => x*73856093 ^ y*19349663 ^ z*83492791;
  parts.forEach((p, j) => {
    if (j === i) return; const b = p.box ?? box(p.v);
    if ([0,1,2].some(k => b.min[k] > me.max[k] + pad || b.max[k] < me.min[k] - pad)) return;
    const v = p.v, f = p.f;
    for (let t = 0; t < f.length; t += 3) {
      const q = [3*f[t], 3*f[t+1], 3*f[t+2]], id = T.length/9;
      for (const o of q) T.push(v[o], v[o+1], v[o+2]);
      const lo = [0,1,2].map(k => Math.floor((Math.min(v[q[0]+k], v[q[1]+k], v[q[2]+k]) - pad)/G)),
            hi = [0,1,2].map(k => Math.floor((Math.max(v[q[0]+k], v[q[1]+k], v[q[2]+k]) + pad)/G));
      if ([0,1,2].some(k => hi[k] < Math.floor((me.min[k] - pad)/G) || lo[k] > Math.floor((me.max[k] + pad)/G))) continue;
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const c = key(x, y, z), l = cells.get(c); if (l) l.push(id); else cells.set(c, [id]); }
    }
  });
  const r2 = CONTACT*CONTACT;
  return (x, y, z) => { const l = cells.get(key(Math.floor(x/G), Math.floor(y/G), Math.floor(z/G))); if (!l) return false;
    for (const t of l) if (ptTri2(x, y, z, T, 9*t) < r2) return true; return false; };
}
function box(v) { const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[i+k]); max[k] = Math.max(max[k], v[i+k]); }
  return {min, max}; }
// squared distance from a point to triangle T[o..o+8] (Ericson, Real-Time Collision Detection 5.1.5)
function ptTri2(px, py, pz, T, o) {
  const ax = T[o], ay = T[o+1], az = T[o+2], bx = T[o+3], by = T[o+4], bz = T[o+5], cx = T[o+6], cy = T[o+7], cz = T[o+8];
  const abx = bx-ax, aby = by-ay, abz = bz-az, acx = cx-ax, acy = cy-ay, acz = cz-az, apx = px-ax, apy = py-ay, apz = pz-az;
  const d1 = abx*apx + aby*apy + abz*apz, d2 = acx*apx + acy*apy + acz*apz;
  const at = (x, y, z) => (px-x)**2 + (py-y)**2 + (pz-z)**2;
  if (d1 <= 0 && d2 <= 0) return at(ax, ay, az);
  const bpx = px-bx, bpy = py-by, bpz = pz-bz, d3 = abx*bpx + aby*bpy + abz*bpz, d4 = acx*bpx + acy*bpy + acz*bpz;
  if (d3 >= 0 && d4 <= d3) return at(bx, by, bz);
  const vc = d1*d4 - d3*d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1/(d1-d3); return at(ax + t*abx, ay + t*aby, az + t*abz); }
  const cpx = px-cx, cpy = py-cy, cpz = pz-cz, d5 = abx*cpx + aby*cpy + abz*cpz, d6 = acx*cpx + acy*cpy + acz*cpz;
  if (d6 >= 0 && d5 <= d6) return at(cx, cy, cz);
  const vb = d5*d2 - d1*d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2/(d2-d6); return at(ax + t*acx, ay + t*acy, az + t*acz); }
  const va = d3*d6 - d5*d4;
  if (va <= 0 && d4-d3 >= 0 && d5-d6 >= 0) { const t = (d4-d3)/((d4-d3) + (d5-d6)); return at(bx + t*(cx-bx), by + t*(cy-by), bz + t*(cz-bz)); }
  const dn = 1/(va + vb + vc), v = vb*dn, w = vc*dn;
  return at(ax + abx*v + acx*w, ay + aby*v + acy*w, az + abz*v + acz*w);
}

// ---------- refine: split edges until none is too long, bends the rings too much, or crosses a contact edge ----------
// S = {P: world xyz[], X: print xyz[], r: rho[], c: contact[]}, F: triangle ids, own: original triangle per triangle.
function refine(S, F, own, add, rhoOf, k) {
  for (let it = 0; it < 16; it++) {
    const mids = new Map(); let any = false;
    const mid = (a, b) => { const key = a < b ? a*4194304 + b : b*4194304 + a; let m = mids.get(key); if (m !== undefined) return m;
      const P = S.P, len = Math.hypot(P[3*a]-P[3*b], P[3*a+1]-P[3*b+1], P[3*a+2]-P[3*b+2]);
      const w = [(P[3*a]+P[3*b])/2, (P[3*a+1]+P[3*b+1])/2, (P[3*a+2]+P[3*b+2])/2];
      let split = len > EMAX || (len > EMINC && S.c[a] !== S.c[b]);
      if (!split && rhoOf && len > .3) { const r = rhoOf(w); split = Math.abs(r - (S.r[a] + S.r[b])/2)*k > TOL; }
      m = split ? add(w) : -1; if (split) any = true; mids.set(key, m); return m; };
    const NF = [], NO = [];
    for (let t = 0; t < F.length; t += 3) {
      const v = [F[t], F[t+1], F[t+2]], m = [mid(v[0], v[1]), mid(v[1], v[2]), mid(v[2], v[0])], o = own[t/3], n = m.filter(x => x >= 0).length;
      const put = (a, b, c) => { NF.push(a, b, c); NO.push(o); };
      if (!n) { put(...v); continue; }
      if (n === 3) { put(v[0], m[0], m[2]); put(m[0], v[1], m[1]); put(m[2], m[1], v[2]); put(m[0], m[1], m[2]); continue; }
      // rotate so the split edges come first: one split -> edge 0; two -> edges 0 and 1
      let r = 0; if (n === 1) r = m.findIndex(x => x >= 0); else r = (m.findIndex(x => x < 0) + 1) % 3;
      const a = v[r], b = v[(r+1)%3], c = v[(r+2)%3], mab = m[r], mbc = m[(r+1)%3];
      if (n === 1) { put(a, mab, c); put(mab, b, c); }
      else { put(mab, b, mbc); put(a, mab, mbc); put(a, mbc, c); }
    }
    F = NF; own = NO; if (!any) break;
  }
  return {F, own};
}

// the joint triangles of every part, for the preview (assembly frame): [{v, f}]
// A triangle is a joint when its middle touches another part: two or three corners in contact, or one and its
// centroid. (All three corners missed the triangles that straddle the edge of a contact area: a fuzzy fringe.)
function isJoint(S, v, near) {
  const n = S.c[v[0]] + S.c[v[1]] + S.c[v[2]]; if (n !== 1) return n > 1;
  const P = S.P; return near((P[3*v[0]] + P[3*v[1]] + P[3*v[2]])/3, (P[3*v[0]+1] + P[3*v[1]+1] + P[3*v[2]+1])/3, (P[3*v[0]+2] + P[3*v[1]+2] + P[3*v[2]+2])/3);
}
// The preview's mesh of each part: refined where contact starts and stops (cached per parts array).
const PREP = new WeakMap();
function prep(parts, i) {
  let c = PREP.get(parts); if (!c) PREP.set(parts, c = []);
  if (c[i]) return c[i];
  const p = parts[i], near = contactTest(parts, i), S = {P: [], c: []};
  const add = w => { S.P.push(...w); S.c.push(near(...w)); return S.c.length - 1; };
  for (let j = 0; j < p.v.length; j += 3) add([p.v[j], p.v[j+1], p.v[j+2]]);
  const r = refine(S, [...p.f], Array.from({length: p.f.length/3}, (_, t) => t), add, null, 1);
  const joint = new Uint8Array(r.F.length/3); for (let t = 0; t < r.F.length; t += 3) joint[t/3] = isJoint(S, [r.F[t], r.F[t+1], r.F[t+2]], near);
  return c[i] = {S, F: r.F, own: r.own, joint, v: new Float32Array(S.P)};
}
// the joint triangles of every part, for the preview (assembly frame): [{v, f}]
export function contactMeshes(parts) {
  return parts.map((_, i) => { const {F, joint, v} = prep(parts, i), out = [];
    for (let t = 0; t < F.length; t += 3) if (joint[t/3]) out.push(F[t], F[t+1], F[t+2]);
    return {v, f: new Uint32Array(out)}; });
}
// the triangles that will get fuzzy skin (on their earlywood), over the same meshes as contactMeshes: [f]
// prints: the print layout's poses (per part {M: assembly -> print} or null: as it lies in the log)
const printPose = (p, pl, pr) => pr?.M || viewFromWorld(p, pl);
export function fuzzFaces(parts, place, keep, exp, prints) {
  return parts.map((p, i) => {
    const o = {...EXPORT_DEF, ...exp?.[i]}; if (!fuzzOn(o)) return new Uint32Array(0);
    const {S, F, own, joint} = prep(parts, i), M = printPose(p, place[i], prints?.[i]), ks = new Set(keep?.[i] || []);
    const X = printCoords(S.P, M), out = [], side = sideTest(p, M, o.faces);
    for (let t = 0; t < F.length; t += 3) { const v = [F[t], F[t+1], F[t+2]];
      if (ks.has(own[t/3]) || joint[t/3]) continue;
      if (side(X, v)) out.push(...v); }
    return new Uint32Array(out);
  });
}
const printCoords = (P, M) => { const X = new Float64Array(P.length);
  for (let j = 0; j < P.length; j += 3) for (let r = 0; r < 3; r++) X[j+r] = M[4*r]*P[j] + M[4*r+1]*P[j+1] + M[4*r+2]*P[j+2] + M[4*r+3];
  return X; };
// (X, [a, b, c]) -> does this triangle (print coords) get fuzz: a side (not top or bottom), and for 'outside', one
// that looks out into the open
function sideTest(p, M, faces) {
  if (faces === 'none') return () => false;
  const out = faces === 'all' ? null : outsideTest(printCoords(p.v, M), p.f);
  return (X, v) => {
    const e1 = [0,1,2].map(j => X[3*v[1]+j] - X[3*v[0]+j]), e2 = [0,1,2].map(j => X[3*v[2]+j] - X[3*v[0]+j]);
    const n = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]], nl = Math.hypot(...n);
    if (!(nl > 1e-12) || Math.abs(n[2]/nl) > TOPZ) return false;
    if (!out) return true;
    const hl = Math.hypot(n[0], n[1]), c = [0,1,2].map(j => (X[3*v[0]+j] + X[3*v[1]+j] + X[3*v[2]+j])/3);
    return out(c, [n[0]/hl, n[1]/hl, 0]);
  };
}
// a level ray from c along d: does it leave the part without hitting it? (part triangles binned by height)
function outsideTest(V, F) {
  const BIN = .5, bins = new Map();
  for (let t = 0; t < F.length; t += 3) { const z = [V[3*F[t]+2], V[3*F[t+1]+2], V[3*F[t+2]+2]];
    for (let b = Math.floor(Math.min(...z)/BIN); b <= Math.floor(Math.max(...z)/BIN); b++) { const l = bins.get(b); if (l) l.push(t); else bins.set(b, [t]); } }
  return (c, d) => { const l = bins.get(Math.floor(c[2]/BIN)); if (!l) return true;
    const o = [c[0] + .02*d[0], c[1] + .02*d[1], c[2]];
    for (const t of l) if (rayHits(o, d, V, F, t)) return false;
    return true; };
}
function rayHits(o, d, v, f, t) {   // Möller–Trumbore, any hit ahead
  const a = 3*f[t], b = 3*f[t+1], c = 3*f[t+2];
  const e1x = v[b]-v[a], e1y = v[b+1]-v[a+1], e1z = v[b+2]-v[a+2], e2x = v[c]-v[a], e2y = v[c+1]-v[a+1], e2z = v[c+2]-v[a+2];
  const px = d[1]*e2z - d[2]*e2y, py = d[2]*e2x - d[0]*e2z, pz = d[0]*e2y - d[1]*e2x, det = e1x*px + e1y*py + e1z*pz;
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1/det, sx = o[0]-v[a], sy = o[1]-v[a+1], sz = o[2]-v[a+2], u = (sx*px + sy*py + sz*pz)*inv; if (u < 0 || u > 1) return false;
  const qx = sy*e1z - sz*e1y, qy = sz*e1x - sx*e1z, qz = sx*e1y - sy*e1x, w = (d[0]*qx + d[1]*qy + d[2]*qz)*inv; if (w < 0 || u + w > 1) return false;
  return (e2x*qx + e2y*qy + e2z*qz)*inv > 1e-6;
}

// ---------- one part ----------
// returns {part: {v, f}, mods: [{name, kind, v, f}], recessed: bool} in the print frame (mm, z up, not yet on the bed).
// pr: the part's pose in the print layout ({M: assembly -> print}), or null to print it as it lies in the log.
export function buildPart(parts, i, pl, k, L, keep, opts, MFw, pr) {
  const p = parts[i], M = viewFromWorld(p, pl), P = printPose(p, pl, pr), near = contactTest(parts, i), keepSet = new Set(keep || []), side = sideTest(p, P, opts.faces);
  const S = {P: [], X: [], r: [], c: [], a: []};   // a: how far along the log (mm), for its ends
  const tf = (A, w) => [0,1,2].map(j => A[4*j]*w[0] + A[4*j+1]*w[1] + A[4*j+2]*w[2] + A[4*j+3]);
  const toX = w => tf(P, w), rhoW = w => { const x = tf(M, w); return rhoAt(L, x[1]/k, x[2]/k, x[0]/k); };
  const add = w => { S.P.push(...w); S.X.push(...toX(w)); S.r.push(rhoW(w)); S.a.push(tf(M, w)[0]); S.c.push(near(...w)); return S.r.length - 1; };
  for (let j = 0; j < p.v.length; j += 3) add([p.v[j], p.v[j+1], p.v[j+2]]);
  const {F, own} = refine(S, [...p.f], Array.from({length: p.f.length/3}, (_, t) => t), add, rhoW, k);

  // cut each triangle along the band boundaries; new points sit on refined edges, keyed by (edge, level)
  const B = L.B, levels = [], edgePts = new Map(), X = S.X, R = S.r, A = S.a;
  for (let j = 1; j < B.length && B[j] < LOGR; j++) levels.push(B[j]); levels.push(LOGR);
  const pt = (u, v, li) => { if (u > v) [u, v] = [v, u]; const key = `${u}_${v}_${li}`; let id = edgePts.get(key);
    if (id === undefined) { const t = (levels[li] - R[u])/(R[v] - R[u]); id = R.length;
      X.push(X[3*u] + t*(X[3*v]-X[3*u]), X[3*u+1] + t*(X[3*v+1]-X[3*u+1]), X[3*u+2] + t*(X[3*v+2]-X[3*u+2])); A.push(A[u] + t*(A[v]-A[u])); R.push(levels[li]); edgePts.set(key, id); }
    return id; };
  const lvlIdx = r => { let lo = 0, hi = levels.length; while (lo < hi) { const m = (lo+hi) >> 1; if (levels[m] <= r) lo = m+1; else hi = m; } return lo; };   // first level > r
  const groups = {top: [], side: [], edge: []}, levelsTop = new Map(), merge = opts.merge && opts.finish !== 'none' && MFw;
  const zEnd = LOGH*k;
  for (let t = 0; t < F.length; t += 3) {
    const v = [F[t], F[t+1], F[t+2]], o = own[t/3];
    const e1 = [0,1,2].map(j => X[3*v[1]+j] - X[3*v[0]+j]), e2 = [0,1,2].map(j => X[3*v[2]+j] - X[3*v[0]+j]);
    const n = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]], nl = Math.hypot(...n); if (!(nl > 1e-12)) continue;
    const nz = n[2]/nl, free = !keepSet.has(o) && !isJoint(S, v, near);
    let g = nz > TOPZ ? groups.top : free && side(X, v) ? groups.edge : groups.side;
    if (g === groups.top && merge) {   // a level top face: its earlywood is redrawn in 2D, below
      const zs = v.map(x => X[3*x+2]), z = (zs[0] + zs[1] + zs[2])/3;
      if (Math.max(...zs) - Math.min(...zs) < .01) { const key = z.toFixed(2); let lv = levelsTop.get(key);
        if (!lv) levelsTop.set(key, lv = {z, all: [], early: []});
        lv.all.push(...v); g = lv.early; }
    }
    const rs = v.map(x => R[x]), l0 = lvlIdx(Math.min(...rs)), l1 = lvlIdx(Math.max(...rs));   // levels l0..l1-1 cross it
    const early = (ids, rm) => { if (rm >= LOGR) return false; const zc = (A[ids[0]] + A[ids[1]] + A[ids[2]])/3; if (Math.abs(zc) > zEnd) return false;
      return (bandOf(L, rm) % 2 === 1) !== !!opts.invert; };
    if (l0 === l1) { if (early(v, (rs[0]+rs[1]+rs[2])/3)) g.push(...v); continue; }
    // polygon points: {id, e: [u, v] original edge or null}
    let poly0 = v.map(id => ({id, e: null}));
    for (let li = l0; li <= l1; li++) {   // band between levels[li-1] and levels[li]
      let poly = poly0;
      if (li > l0) poly = clip(poly, li-1, true);
      if (li < l1) poly = clip(poly, li, false);
      if (poly.length < 3) continue;
      const rm = poly.reduce((s, q) => s + R[q.id], 0)/poly.length;
      if (!early(poly.slice(0, 3).map(q => q.id), rm)) continue;
      for (let j = 1; j < poly.length-1; j++) g.push(poly[0].id, poly[j].id, poly[j+1].id);
    }
    function clip(poly, li, keepAbove) {
      const L0 = levels[li], ins = q => keepAbove ? R[q.id] >= L0 : R[q.id] <= L0, out = [];
      for (let j = 0; j < poly.length; j++) {
        const a = poly[j], b = poly[(j+1) % poly.length], ia = ins(a), ib = ins(b);
        if (ia) out.push(a);
        if (ia !== ib) { const e = a.e && !b.e ? a.e : b.e && !a.e ? b.e : a.e ? a.e : [a.id, b.id];
          if ((R[e[0]] - L0)*(R[e[1]] - L0) < 0) out.push({id: pt(e[0], e[1], li), e}); }
      }
      return out;
    }
  }
  const Xv = X;
  const fuzz = opts.fuzz;
  const mods = [];
  // finish 'none': no grain skins; no fuzz (faces 'none' or thickness 0): the free sides are plain grain (or nothing)
  const grain = opts.finish !== 'none', fuzzy = fuzzOn(opts);
  if (!fuzzy) { groups.side.push(...groups.edge); groups.edge = []; }
  const top = [];
  if (grain && groups.top.length) top.push(prism(groups.top, Xv, 'up'));
  if (grain) for (const lv of levelsTop.values()) { const m = mergedTop(lv, Xv, MFw); if (m) top.push(m); }
  if (top.length) mods.push({name: 'grain top', kind: 'grain', ...joinMeshes(top)});
  if (grain && groups.side.length) mods.push({name: 'grain', kind: 'grain', ...prism(groups.side, Xv, 'normal')});
  if (groups.edge.length) mods.push({name: 'grain edge', kind: 'edge', ...prism(groups.edge, Xv, 'normal')});

  // the part, its free earlywood sides sunk sideways by the fuzz thickness
  const pv = new Float32Array(p.v.length);
  for (let j = 0; j < p.v.length; j += 3) pv.set(toX([p.v[j], p.v[j+1], p.v[j+2]]), j);
  let part = {v: pv, f: p.f}, recessed = false;
  if (groups.edge.length && MFw) {
    const rc = prism(groups.edge, Xv, 'recess', fuzz), {Manifold, Mesh} = MFw;
    const mk = m => { const me = new Mesh({numProp: 3, vertProperties: m.v, triVerts: m.f}); me.merge(); return new Manifold(me); };
    let A, Bm, C;
    try { A = mk(part); Bm = mk(rc);
      if (A.status() === 'NoError' && Bm.status() === 'NoError') { C = A.subtract(Bm); const m = C.getMesh();
        part = {v: m.vertProperties.slice(), f: m.triVerts.slice()}; recessed = true; } }
    catch (err) { console.warn('recess failed', err); }
    finally { A?.delete(); Bm?.delete(); C?.delete(); }
  }
  return {part, mods, recessed};
}

// One level of top faces: its earlywood as a 2D region, opened then closed by MERGE/2 (so no band of either wood
// is narrower than MERGE), kept inside the faces, and extruded from DEPTH below to OUT above.
function mergedTop(lv, X, MFw) {
  if (!lv.early.length) return null;
  const {CrossSection} = MFw, r = MERGE/2, live = [];
  const cs = ids => { const P = [];
    for (let t = 0; t < ids.length; t += 3) { const q = [ids[t], ids[t+1], ids[t+2]].map(id => [X[3*id], X[3*id+1]]);
      const a = (q[1][0]-q[0][0])*(q[2][1]-q[0][1]) - (q[1][1]-q[0][1])*(q[2][0]-q[0][0]);
      if (Math.abs(a) < 1e-12) continue; P.push(a > 0 ? q : q.reverse()); }
    const c = new CrossSection(P); live.push(c); return c; };
  const step = (c, d) => { const o = c.offset(d, 'Round', 2, 24); live.push(o); return o; };
  try {
    const all = cs(lv.all), early = cs(lv.early);
    const done = step(step(step(step(early, -r), r), r), -r).intersect(all); live.push(done);
    if (done.isEmpty()) return null;
    const e = done.extrude(DEPTH + OUT), m = e.translate([0, 0, lv.z - DEPTH]), g = m.getMesh(); e.delete(); m.delete();
    return {v: Float32Array.from(g.vertProperties), f: Uint32Array.from(g.triVerts)};
  } finally { for (const c of live) c.delete(); }
}
const joinMeshes = ms => { if (ms.length === 1) return ms[0];
  const v = new Float32Array(ms.reduce((s, m) => s + m.v.length, 0)), f = new Uint32Array(ms.reduce((s, m) => s + m.f.length, 0));
  let nv = 0, nf = 0; for (const m of ms) { v.set(m.v, nv); for (let j = 0; j < m.f.length; j++) f[nf+j] = m.f[j] + nv/3; nv += m.v.length; nf += m.f.length; }
  return {v, f}; };

// Thicken a set of surface triangles (ids into X) into a closed skin: the outer copy OUT above the surface, the
// inner copy DEPTH below it (straight down for 'up'; along the vertex normal for 'normal'; for 'recess' fuzz mm in,
// sideways only), with walls along the boundary edges.
function prism(tris, X, mode, fuzz = 0) {
  const loc = new Map(), V = []; const li = id => { let j = loc.get(id); if (j === undefined) { j = V.length; loc.set(id, j); V.push(id); } return j; };
  const T = tris.map(li), n = V.length, N = new Float64Array(3*n), Hh = new Float64Array(3*n);
  for (let t = 0; t < T.length; t += 3) {
    const a = V[T[t]], b = V[T[t+1]], c = V[T[t+2]];
    const e1 = [0,1,2].map(j => X[3*b+j] - X[3*a+j]), e2 = [0,1,2].map(j => X[3*c+j] - X[3*a+j]);
    const cr = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]];   // area-weighted
    const hl = Math.hypot(cr[0], cr[1]) || 1;
    for (const q of [T[t], T[t+1], T[t+2]]) for (let j = 0; j < 3; j++) { N[3*q+j] += cr[j]; if (j < 2) Hh[3*q+j] += cr[j]/hl*Math.hypot(...cr); }
  }
  const v = new Float32Array(6*n);
  for (let q = 0; q < n; q++) {
    const id = V[q], x = [X[3*id], X[3*id+1], X[3*id+2]];
    const nl = Math.hypot(N[3*q], N[3*q+1], N[3*q+2]) || 1, nn = [N[3*q]/nl, N[3*q+1]/nl, N[3*q+2]/nl];
    let o, d;
    if (mode === 'up') { o = [0, 0, OUT]; d = [0, 0, -DEPTH]; }
    else if (mode === 'normal') { o = nn.map(c => c*OUT); d = nn.map(c => -c*DEPTH); }
    else { const hl = Math.hypot(Hh[3*q], Hh[3*q+1]) || 1, h = [Hh[3*q]/hl, Hh[3*q+1]/hl, 0];
      o = nn.map(c => c*OUT); d = h.map(c => -c*fuzz*1.05); }
    v.set([x[0]+o[0], x[1]+o[1], x[2]+o[2]], 3*q); v.set([x[0]+d[0], x[1]+d[1], x[2]+d[2]], 3*(n+q));
  }
  // miter the recess at corners between side faces: each face should sink by the full fuzz
  if (mode === 'recess') {
    const lim = new Float64Array(n).fill(1);
    for (let t = 0; t < T.length; t += 3) {
      const a = V[T[t]], b = V[T[t+1]], c = V[T[t+2]];
      const e1 = [0,1,2].map(j => X[3*b+j] - X[3*a+j]), e2 = [0,1,2].map(j => X[3*c+j] - X[3*a+j]);
      const cr = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2]], hl = Math.hypot(cr[0], cr[1]); if (!(hl > 0)) continue;
      for (const q of [T[t], T[t+1], T[t+2]]) { const H = Math.hypot(Hh[3*q], Hh[3*q+1]) || 1, d = (cr[0]*Hh[3*q] + cr[1]*Hh[3*q+1])/(hl*H); lim[q] = Math.min(lim[q], d); }
    }
    for (let q = 0; q < n; q++) { const s = 1/Math.max(lim[q], .5), id = V[q];
      for (let j = 0; j < 2; j++) v[3*(n+q)+j] = X[3*id+j] + (v[3*(n+q)+j] - X[3*id+j])*s; }
  }
  const f = [], dir = new Set();
  for (let t = 0; t < T.length; t += 3) { const a = T[t], b = T[t+1], c = T[t+2];
    f.push(a, b, c, n+a, n+c, n+b); dir.add(a*4194304 + b); dir.add(b*4194304 + c); dir.add(c*4194304 + a); }
  for (let t = 0; t < T.length; t += 3) for (let j = 0; j < 3; j++) {
    const a = T[t+j], b = T[t+(j+1)%3]; if (dir.has(b*4194304 + a)) continue;   // inner edge
    f.push(a, n+a, n+b, a, n+b, b); }
  return {v, f: new Uint32Array(f)};
}

// ---------- the whole assembly -> slicer project files ----------
// opts[i] = {finish, fuzz, pdist} for part i; keep[i] = part i's excluded original triangles;
// slicer: 'prusa' (PrusaSlicer 3) or 'orca' (OrcaSlicer / Bambu Studio). Settings are written with PrusaSlicer's
// names and renamed for Orca (ORCA_KEYS).
export const SLICERS = {prusa: 'PrusaSlicer 3', orca: 'OrcaSlicer'};
export async function exportProject(parts, place, k, proc, keep, opts, onProgress, slicer = 'prusa', prints = null) {
  const L = genLog(proc), MFw = await loadManifold(), objs = [], notes = [];
  for (let i = 0; i < parts.length; i++) {
    onProgress?.(i, parts.length);
    const b = buildPart(parts, i, place[i], k, L, keep?.[i], opts[i], MFw, prints?.[i]);
    if (b.mods.some(m => m.kind === 'edge') && !b.recessed) notes.push(parts[i].name);
    objs.push({name: parts[i].name, opts: opts[i], ...b});
  }
  // parts that print in one object of the print layout (a print-in-place hinge) stay one object, as laid out there
  const groups = new Map();
  objs.forEach((o, i) => { const key = prints?.[i] ? 'p' + prints[i].obj : 'i' + i; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(o); });
  bedLayout([...groups.values()]);
  const cfg = (o, kind) => { const top = FINISHES[o.finish]?.[1], grain = top ? {fill_angle: 135, ...top} : {};
    return kind === 'edge' ? {...grain, fuzzy_skin: 'external', fuzzy_skin_thickness: +o.fuzz, fuzzy_skin_point_dist: +o.pdist} : grain; };
  const objects = [...groups.values()].map(g => ({name: g.map(o => o.name).join(' + '), config: {fill_angle: 45, ironing: false},
    volumes: g.flatMap(o => [{name: o.name, type: 'ModelPart', config: {}, ...o.part},
      ...o.mods.map(m => ({name: `${o.name} ${m.name}`, type: 'ParameterModifier', config: cfg(o.opts, m.kind), v: m.v, f: m.f}))])}));
  return {files: slicer === 'orca' ? orcaProject(objects) : project(objects), notes};
}

// put the objects (each a group of parts, kept as they are to each other) side by side on the bed; the user
// arranges them in the slicer
function bedLayout(groups, W = 230, gap = 6) {
  let x = 10, y = 10, row = 0;
  for (const g of groups) {
    const bs = g.map(o => box(o.part.v)), b = {min: [0,1,2].map(k => Math.min(...bs.map(q => q.min[k]))), max: [0,1,2].map(k => Math.max(...bs.map(q => q.max[k])))};
    const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
    if (x > 10 && x + w > W) { x = 10; y += row + gap; row = 0; }
    const s = [x - b.min[0], y - b.min[1], -b.min[2]];
    for (const o of g) for (const m of [o.part, ...o.mods]) { const v = m.v; for (let j = 0; j < v.length; j += 3) { v[j] += s[0]; v[j+1] += s[1]; v[j+2] += s[2]; } }
    x += w + gap; row = Math.max(row, d);
  }
}

// PrusaSlicer 3 project: 3D/3dmodel.model + Metadata/PrusaSlicer3_project.json. No presets (config_containers
// empty): PrusaSlicer keeps the printer, filament and print the user has selected.
export function project(objects) {
  const enc = new TextEncoder(), chunks = [], json = {project: {id: uuid(), version: 1}, config_containers: [], objects: []};
  const nm = objects.reduce((s, o) => s + o.volumes.length, 0);
  let mid = 1, vid = nm + 1, oid = 2*nm + 1; const vobjs = [], mobjs = [], items = [];
  const xs = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const f4 = x => { const s = x.toFixed(4); return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
  chunks.push('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n <metadata name="Application">Woodshop</metadata>\n <resources>\n');
  for (const o of objects) {
    const comps = [], jv = [];
    for (const v of o.volumes) {
      let s = ` <object id="${mid}" type="model"><mesh><vertices>\n`;
      const V = v.v, F = v.f, parts = [s];
      for (let j = 0; j < V.length; j += 3) parts.push(`<vertex x="${f4(V[j])}" y="${f4(V[j+1])}" z="${f4(V[j+2])}"/>\n`);
      parts.push('</vertices><triangles>\n');
      for (let j = 0; j < F.length; j += 3) parts.push(`<triangle v1="${F[j]}" v2="${F[j+1]}" v3="${F[j+2]}"/>\n`);
      parts.push('</triangles></mesh></object>\n'); chunks.push(parts.join(''));
      vobjs.push(` <object id="${vid}" name="${xs(v.name)}" type="model"><components><component objectid="${mid}"/></components></object>\n`);
      comps.push(`<component objectid="${vid}"/>`);
      jv.push({id: vid, type: v.type, source: {objectIdx: -1, volumeIdx: -1}, volume_settings: v.config});
      mid++; vid++;
    }
    mobjs.push(` <object id="${oid}" name="${xs(o.name)}" type="model"><components>${comps.join('')}</components></object>\n`);
    items.push(`  <item objectid="${oid}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n`);
    json.objects.push({id: oid, volumes: jv, object_settings: o.config}); oid++;
  }
  chunks.push(...vobjs, ...mobjs, ' </resources>\n <build>\n', ...items, ' </build>\n</model>\n');
  return {
    '[Content_Types].xml': enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="json" ContentType="application/json"/></Types>'),
    '_rels/.rels': enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/><Relationship Target="/Metadata/PrusaSlicer3_project.json" Id="rel-3" Type="http://schemas.prusa3d.cz/package/2024/relationships/metadata/projectfile"/></Relationships>'),
    '3D/3dmodel.model': enc.encode(chunks.join('')),
    'Metadata/PrusaSlicer3_project.json': enc.encode(JSON.stringify(json)),
  };
}

// OrcaSlicer's names for the settings above (checked against OrcaSlicer 2.5.3; Bambu Studio is untested). fill_angle turns every infill in
// PrusaSlicer; in Orca the top surfaces follow the solid infill's direction.
const ORCA_KEYS = {fill_angle: 'solid_infill_direction', top_fill_pattern: 'top_surface_pattern',
  fuzzy_skin_point_dist: 'fuzzy_skin_point_distance', ironing: 'ironing_type'};
const orcaConfig = c => Object.entries(c).map(([key, v]) => key === 'ironing' ? ['ironing_type', v ? 'top' : 'no ironing'] : [ORCA_KEYS[key] || key, String(v)]);
const ORCA_TYPE = {ModelPart: 'normal_part', ParameterModifier: 'modifier_part', NegativeVolume: 'negative_part'};

// OrcaSlicer / Bambu Studio project (their "BBL" 3MF): 3D/3dmodel.model holds each object as components that point
// into 3D/Objects/object_N.model (the production extension); Metadata/model_settings.config carries the names, the
// part types and the settings, per object and per part. No project_settings.config: the slicer keeps the
// printer, filament and process the user has selected.
export function orcaProject(objects) {
  const enc = new TextEncoder(), out = {}, P = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
  const xs = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const f4 = x => { const s = x.toFixed(4); return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
  const md = (key, v, ind) => `${ind}<metadata key="${xs(key)}" value="${xs(v)}"/>\n`;
  const nm = objects.reduce((s, o) => s + o.volumes.length, 0), ID = '1 0 0 0 1 0 0 0 1 0 0 0';
  let vid = 1, oid = nm + 1; const mobjs = [], items = [], rels = [], cfg = [], plate = [];
  objects.forEach((o, n) => {
    const path = `3D/Objects/object_${n + 1}.model`, sub = [], comps = [], parts = [];
    for (const v of o.volumes) {
      const V = v.v, F = v.f, c = [` <object id="${vid}" p:UUID="${uid(vid)}" type="model">\n  <mesh>\n   <vertices>\n`];
      for (let j = 0; j < V.length; j += 3) c.push(`    <vertex x="${f4(V[j])}" y="${f4(V[j+1])}" z="${f4(V[j+2])}"/>\n`);
      c.push('   </vertices>\n   <triangles>\n');
      for (let j = 0; j < F.length; j += 3) c.push(`    <triangle v1="${F[j]}" v2="${F[j+1]}" v3="${F[j+2]}"/>\n`);
      c.push('   </triangles>\n  </mesh>\n </object>\n'); sub.push(c.join(''));
      comps.push(`    <component p:path="/${path}" objectid="${vid}" p:UUID="${uid(vid, 1)}" transform="${ID}"/>\n`);
      parts.push(`    <part id="${vid}" subtype="${ORCA_TYPE[v.type]}">\n` + md('name', v.name, '      ') + md('matrix', '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1', '      ')
        + orcaConfig(v.config).map(([key, x]) => md(key, x, '      ')).join('') + '    </part>\n');
      vid++;
    }
    out[path] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${P}>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n${sub.join('')} </resources>\n <build/>\n</model>\n`);
    rels.push(` <Relationship Target="/${path}" Id="rel-${n + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n`);
    mobjs.push(`  <object id="${oid}" p:UUID="${uid(oid)}" type="model">\n   <components>\n${comps.join('')}   </components>\n  </object>\n`);
    items.push(`  <item objectid="${oid}" p:UUID="${uid(oid, 2)}" transform="${ID}" printable="1"/>\n`);
    cfg.push(`  <object id="${oid}">\n` + md('name', o.name, '    ') + md('extruder', 1, '    ') + orcaConfig(o.config).map(([key, x]) => md(key, x, '    ')).join('') + parts.join('') + '  </object>\n');
    plate.push(`    <model_instance>\n${md('object_id', oid, '      ')}${md('instance_id', 0, '      ')}${md('identify_id', oid, '      ')}    </model_instance>\n`);
    oid++;
  });
  out['3D/3dmodel.model'] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${P}>\n <metadata name="Application">Woodshop</metadata>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n${mobjs.join('')} </resources>\n <build p:UUID="${uid(0, 3)}">\n${items.join('')} </build>\n</model>\n`);
  out['3D/_rels/3dmodel.model.rels'] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n${rels.join('')}</Relationships>\n`);
  out['Metadata/model_settings.config'] = enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${cfg.join('')}  <plate>\n${md('plater_id', 1, '    ')}${md('plater_name', '', '    ')}${md('locked', 'false', '    ')}${plate.join('')}  </plate>\n  <assemble>\n  </assemble>\n</config>\n`);
  out['[Content_Types].xml'] = enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n <Default Extension="config" ContentType="text/xml"/>\n</Types>\n');
  out['_rels/.rels'] = enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n');
  return out;
}
// stable UUIDs, as Orca writes them: the id in front, a fixed tail per kind
const uid = (id, kind = 0) => `${id.toString(16).padStart(8, '0')}-${['61cb', 'b206', 'b1ec', '22b5'][kind]}-4c03-9d28-80fed5dfa1dc`;
const uuid = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16 | 0; return (c === 'x' ? r : r & 3 | 8).toString(16); });
