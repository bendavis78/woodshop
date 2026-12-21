// Mesh helpers: split an assembly into parts, find each part's box axes, and test which faces are exposed.
import {dot, cross, sub, norm} from './mat.js';
const TAU = 2*Math.PI;

export function bounds(v) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { const x = v[i+k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; }
  return {min: mn, max: mx};
}

// Split a triangle soup into its separate bodies. Vertices are welded by position; triangles join when they share
// an edge that exactly two triangles use (a manifold edge), so bodies that merely touch (coincident faces or
// edges in an assembled STL) stay apart. A shell with negative volume (a cavity) goes back into the body around it.
export function splitShells(v, f, weld = 1e-4) {
  const nv = v.length/3, nt = f.length/3, id = new Int32Array(nv), map = new Map(), first = []; let nu = 0;
  const pos = j => { const i = first[j]; return [v[3*i], v[3*i+1], v[3*i+2]]; };
  const q = 1/weld;
  for (let i = 0; i < nv; i++) {
    const key = Math.round(v[3*i]*q) + ',' + Math.round(v[3*i+1]*q) + ',' + Math.round(v[3*i+2]*q);
    let j = map.get(key); if (j === undefined) { j = nu++; map.set(key, j); first.push(i); } id[i] = j;
  }
  const edges = new Map();   // edge key -> the triangles that use it
  const par = new Int32Array(nt).map((_, i) => i);
  const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let t = 0; t < nt; t++) for (let j = 0; j < 3; j++) {
    const a = id[f[3*t+j]], b = id[f[3*t+(j+1)%3]]; if (a === b) continue;
    const key = a < b ? a*nu + b : b*nu + a, e = edges.get(key);
    if (e) e.push(t); else edges.set(key, [t]);
  }
  const join = (x, y) => { const a = find(x), b = find(y); if (a !== b) par[a] = b; };
  for (const [key, ts] of edges) {
    if (ts.length === 2) { join(ts[0], ts[1]); continue; }
    if (ts.length < 2) continue;
    // A non-manifold edge: bodies that touch along it (coincident faces in an assembled STL). Pair each triangle with
    // the first one met turning round the edge into its own solid (the side its normal points away from).
    const ia = Math.floor(key/nu), ib = key % nu, pa = pos(ia), e = norm(sub(pos(ib), pa));
    const tri = ts.map(t => { let c = -1, d = 0;
      for (let j = 0; j < 3; j++) { const a = id[f[3*t+j]], b = id[f[3*t+(j+1)%3]]; if (a === ia && b === ib) d = 1; else if (a === ib && b === ia) d = -1; }
      for (let j = 0; j < 3; j++) { const q = id[f[3*t+j]]; if (q !== ia && q !== ib) c = q; }
      const w0 = sub(pos(c), pa), w = norm(sub(w0, e.map(x => x*dot(w0, e)))); return {t, d, w}; });
    const X = tri[0].w, Y = cross(e, X);
    for (const q of tri) q.th = Math.atan2(dot(q.w, Y), dot(q.w, X));
    for (const q of tri) {   // d = +1: its normal is e × w, so its solid lies at smaller angles; d = -1 the other way
      let best = null, bd = Infinity;
      for (const o of tri) { if (o === q || o.d === q.d) continue;
        let dist = q.d > 0 ? q.th - o.th : o.th - q.th; dist = ((dist % TAU) + TAU) % TAU; if (dist < 1e-6) dist = TAU;
        if (dist < bd) { bd = dist; best = o; } }
      if (best) join(q.t, best.t);
    }
  }
  const groups = new Map();
  for (let t = 0; t < nt; t++) { const r = find(t); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
  let shells = [...groups.values()].map(ts => {
    const vm = new Map(), V = [], F = new Uint32Array(ts.length*3);
    ts.forEach((t, k) => { for (let j = 0; j < 3; j++) { const o = f[3*t+j]; let n = vm.get(id[o]);
      if (n === undefined) { n = V.length/3; vm.set(id[o], n); V.push(v[3*o], v[3*o+1], v[3*o+2]); } F[3*k+j] = n; } });
    const sv = new Float32Array(V); return {v: sv, f: F, vol: volume(sv, F), b: bounds(sv)};
  });
  shells = shells.filter(s => s.f.length >= 12);   // stray triangles (a closed body has at least 4; a box 12)
  const solids = shells.filter(s => s.vol >= 0), holes = shells.filter(s => s.vol < 0);
  if (!solids.length) return shells.map(s => ({v: s.v, f: s.f}));   // all inverted: leave as is
  for (const h of holes) {   // the smallest solid whose box holds the cavity
    let best = null;
    for (const s of solids) if ([0,1,2].every(k => s.b.min[k] <= h.b.min[k] + 1e-3 && s.b.max[k] >= h.b.max[k] - 1e-3) && (!best || s.vol < best.vol)) best = s;
    if (best) Object.assign(best, merge(best, h)); else solids.push({...h, vol: -h.vol});
  }
  return solids.map(s => ({v: s.v, f: s.f}));
}
function merge(a, b) {
  const v = new Float32Array(a.v.length + b.v.length); v.set(a.v); v.set(b.v, a.v.length);
  const f = new Uint32Array(a.f.length + b.f.length); f.set(a.f); const o = a.v.length/3;
  for (let i = 0; i < b.f.length; i++) f[a.f.length + i] = b.f[i] + o;
  return {v, f};
}
export function volume(v, f) {
  let s = 0;
  for (let t = 0; t < f.length; t += 3) { const a = 3*f[t], b = 3*f[t+1], c = 3*f[t+2];
    s += v[a]*(v[b+1]*v[c+2] - v[b+2]*v[c+1]) - v[a+1]*(v[b]*v[c+2] - v[b+2]*v[c]) + v[a+2]*(v[b]*v[c+1] - v[b+1]*v[c]); }
  return s/6;
}

// Symmetric 3x3 eigenvectors (Jacobi). Returns the columns as an array of 3 unit vectors.
function eigvecs(A) {
  const a = [[A[0],A[1],A[2]],[A[1],A[3],A[4]],[A[2],A[4],A[5]]], V = [[1,0,0],[0,1,0],[0,0,1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0; for (let p = 0; p < 3; p++) for (let q = p+1; q < 3; q++) off += a[p][q]**2; if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) for (let q = p+1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p])/(2*a[p][q]), t = Math.sign(th || 1)/(Math.abs(th) + Math.sqrt(th*th + 1)), c = 1/Math.sqrt(t*t+1), s = t*c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c*x - s*y; a[k][q] = s*x + c*y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c*x - s*y; a[q][k] = s*x + c*y; }
      for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c*x - s*y; V[k][q] = s*x + c*y; }
    }
  }
  return [0,1,2].map(j => norm([V[0][j], V[1][j], V[2][j]]));
}
const ranges = (v, dirs) => dirs.map(d => { let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < v.length; i += 3) { const s = v[i]*d[0] + v[i+1]*d[1] + v[i+2]*d[2]; if (s < mn) mn = s; if (s > mx) mx = s; }
  return {d, min: mn, max: mx, ext: mx - mn}; });

// The part's box axes: the smallest box among the world axes, the principal axes, and the world axes turned about
// each world axis (1° steps, then 0.1°). The world box wins unless another is clearly (7 %) smaller.
export function partAxes(v, f) {
  const n = v.length/3, st = Math.max(1, Math.floor(n/3000)), P = [];
  for (let i = 0; i < n; i += st) P.push(v[3*i], v[3*i+1], v[3*i+2]);
  const sub = new Float32Array(P), vol = ax => ax.reduce((p, a) => p*Math.max(a.ext, 1e-3), 1);
  const W = ranges(v, [[1,0,0],[0,1,0],[0,0,1]]);
  let best = null;
  const tryAxes = dirs => { const r = ranges(sub, dirs), V = vol(r); if (!best || V < best.V) best = {V, dirs}; };
  for (let k = 0; k < 3; k++) {
    const turn = t => { const c = Math.cos(t), s = Math.sin(t), a = (k+1) % 3, b = (k+2) % 3, A = [0,0,0], B = [0,0,0], K = [0,0,0];
      A[a] = c; A[b] = s; B[a] = -s; B[b] = c; K[k] = 1; return [A, B, K]; };
    let bt = 0, bv = Infinity;
    for (let d = 1; d < 90; d++) { const V = vol(ranges(sub, turn(d*Math.PI/180))); if (V < bv) { bv = V; bt = d; } }
    for (let d = bt - 1; d <= bt + 1; d += .1) tryAxes(turn(d*Math.PI/180));
  }
  const pca = principal(v, f); if (pca) tryAxes(pca);
  if (best && best.V < .93*vol(W)) { const d = best.dirs; return ranges(v, [d[0], d[1], cross(d[0], d[1])]); }
  return W;
}
function principal(v, f) {
  let cx = 0, cy = 0, cz = 0, A = 0; const C = [0,0,0,0,0,0], tri = [];
  for (let t = 0; t < f.length; t += 3) {
    const a = [v[3*f[t]], v[3*f[t]+1], v[3*f[t]+2]], b = [v[3*f[t+1]], v[3*f[t+1]+1], v[3*f[t+1]+2]], c = [v[3*f[t+2]], v[3*f[t+2]+1], v[3*f[t+2]+2]];
    const ar = Math.hypot(...cross(sub3(b, a), sub3(c, a)))/2, m = [(a[0]+b[0]+c[0])/3, (a[1]+b[1]+c[1])/3, (a[2]+b[2]+c[2])/3];
    tri.push(ar, m); A += ar; cx += ar*m[0]; cy += ar*m[1]; cz += ar*m[2];
  }
  if (!(A > 0)) return null; cx /= A; cy /= A; cz /= A;
  for (let i = 0; i < tri.length; i += 2) { const w = tri[i], m = tri[i+1], d = [m[0]-cx, m[1]-cy, m[2]-cz];
    C[0] += w*d[0]*d[0]; C[1] += w*d[0]*d[1]; C[2] += w*d[0]*d[2]; C[3] += w*d[1]*d[1]; C[4] += w*d[1]*d[2]; C[5] += w*d[2]*d[2]; }
  const E = eigvecs(C); return [E[0], E[1], cross(E[0], E[1])];
}
const sub3 = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];

// Möller–Trumbore; returns the hit distance or Infinity.
export function rayTri(o, d, v, f, t) {
  const a = 3*f[t], b = 3*f[t+1], c = 3*f[t+2];
  const e1 = [v[b]-v[a], v[b+1]-v[a+1], v[b+2]-v[a+2]], e2 = [v[c]-v[a], v[c+1]-v[a+1], v[c+2]-v[a+2]];
  const p = cross(d, e2), det = dot(e1, p); if (Math.abs(det) < 1e-12) return Infinity;
  const inv = 1/det, s = [o[0]-v[a], o[1]-v[a+1], o[2]-v[a+2]], u = dot(s, p)*inv; if (u < 0 || u > 1) return Infinity;
  const qv = cross(s, e1), w = dot(d, qv)*inv; if (w < 0 || u + w > 1) return Infinity;
  const tt = dot(e2, qv)*inv; return tt > 1e-6 ? tt : Infinity;
}
export function rayBox(o, d, b) {
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < b.min[k] || o[k] > b.max[k]) return false; continue; }
    let a = (b.min[k] - o[k])/d[k], c = (b.max[k] - o[k])/d[k]; if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) return false;
  }
  return true;
}

// ---------- print layout: find each part among the bodies of an as-printed file ----------
// Volume, centroid and inertia (second moments about the centroid) of a closed mesh.
function moments(v, f) {
  const o = [v[0], v[1], v[2]]; let V = 0; const c = [0, 0, 0], M = [0, 0, 0, 0, 0, 0];   // xx xy xz yy yz zz, about o
  for (let t = 0; t < f.length; t += 3) {
    const p = [0, 1, 2].map(j => [v[3*f[t+j]] - o[0], v[3*f[t+j]+1] - o[1], v[3*f[t+j]+2] - o[2]]);
    const d = dot(p[0], cross(p[1], p[2])), s = [0, 1, 2].map(k => p[0][k] + p[1][k] + p[2][k]);
    V += d/6; for (let k = 0; k < 3; k++) c[k] += d/24*s[k];
    const m = (a, b) => d/120*(p[0][a]*p[0][b] + p[1][a]*p[1][b] + p[2][a]*p[2][b] + s[a]*s[b]);
    M[0] += m(0, 0); M[1] += m(0, 1); M[2] += m(0, 2); M[3] += m(1, 1); M[4] += m(1, 2); M[5] += m(2, 2);
  }
  const g = c.map(x => x/V), C = [M[0]/V - g[0]*g[0], M[1]/V - g[0]*g[1], M[2]/V - g[0]*g[2], M[3]/V - g[1]*g[1], M[4]/V - g[1]*g[2], M[5]/V - g[2]*g[2]];
  const E = eigvecs(C), lam = E.map(e => e[0]*(C[0]*e[0] + C[1]*e[1] + C[2]*e[2]) + e[1]*(C[1]*e[0] + C[3]*e[1] + C[4]*e[2]) + e[2]*(C[2]*e[0] + C[4]*e[1] + C[5]*e[2]));
  const ord = [0, 1, 2].sort((a, b) => lam[a] - lam[b]);
  const F = ord.map(i => E[i]); F[2] = cross(F[0], F[1]);   // right-handed, so every candidate below is a turn, not a mirror
  return {V, c: g.map((x, k) => x + o[k]), E: F, lam: ord.map(i => lam[i])};
}
// mean distance (capped at 1 mm) from sample points, moved by (R, t), to the nearest vertex of B
function vertexGrid(v) {
  const G = new Map(), key = (x, y, z) => `${x},${y},${z}`;
  for (let i = 0; i < v.length; i += 3) { const k = key(Math.floor(v[i]), Math.floor(v[i+1]), Math.floor(v[i+2])); const l = G.get(k); if (l) l.push(i); else G.set(k, [i]); }
  return (p) => { let b = 1; const c = p.map(Math.floor);
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const i of G.get(key(c[0]+x, c[1]+y, c[2]+z)) || [])
      b = Math.min(b, Math.hypot(v[i] - p[0], v[i+1] - p[1], v[i+2] - p[2]));
    return b; };
}
const rot = (R, p) => [R[0]*p[0] + R[1]*p[1] + R[2]*p[2], R[3]*p[0] + R[4]*p[1] + R[5]*p[2], R[6]*p[0] + R[7]*p[1] + R[8]*p[2]];
// R (row-major 3x3) taking unit frame A onto frame B: R = Σ B_k A_kᵀ
const frameRot = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => B[0][i]*A[0][j] + B[1][i]*A[1][j] + B[2][i]*A[2][j]));
const turnAbout = (a, deg) => { const r = deg*Math.PI/180, c = Math.cos(r), s = Math.sin(r), C = 1 - c, [x, y, z] = a;
  return [c + x*x*C, x*y*C - z*s, x*z*C + y*s, y*x*C + z*s, c + y*y*C, y*z*C - x*s, z*x*C - y*s, z*y*C + x*s, c + z*z*C]; };
const m33 = (A, B) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j]));

// The rigid motion (4x4, row-major) that puts mesh a onto mesh b, or null if b is not a moved copy of a (mirror
// images don't count). Inertia axes give the candidates; where two axes have (almost) the same inertia, turns about
// the third are tried too. The best candidate must bring a's vertices onto b's (mean 0.02 mm).
export function rigidMatch(a, b, ma = moments(a.v, a.f), mb = moments(b.v, b.f), near = vertexGrid(b.v)) {
  if (Math.abs(ma.V - mb.V) > .01*Math.abs(ma.V) || ma.lam.some((l, k) => Math.abs(l - mb.lam[k]) > .02*Math.max(mb.lam[2], 1e-9))) return null;
  const n = a.v.length/3, st = Math.max(1, Math.floor(n/300)), S = [];
  for (let i = 0; i < n; i += st) S.push([a.v[3*i] - ma.c[0], a.v[3*i+1] - ma.c[1], a.v[3*i+2] - ma.c[2]]);
  const err = R => { let s = 0; for (const p of S) { const q = rot(R, p); s += near([q[0] + mb.c[0], q[1] + mb.c[1], q[2] + mb.c[2]]); } return s/S.length; };
  const same = (i, j) => Math.abs(ma.lam[i] - ma.lam[j]) < .03*ma.lam[2];
  const cands = [];
  for (const s of [[1,1,1], [1,-1,-1], [-1,1,-1], [-1,-1,1]]) cands.push(frameRot(ma.E, mb.E.map((e, k) => e.map(x => x*s[k]))));
  const axis = same(0, 1) && !same(1, 2) ? 2 : same(1, 2) && !same(0, 1) ? 0 : same(0, 1) ? -1 : null;
  let best = {e: Infinity, R: null};
  const tryR = R => { const e = err(R); if (e < best.e) best = {e, R}; };
  if (axis === null) cands.forEach(tryR);
  else if (axis >= 0) {   // turns about the distinct axis (in b's frame), 1°, then refined
    for (const R0 of cands) for (let d = 0; d < 360; d++) tryR(m33(turnAbout(mb.E[axis], d), R0));
    for (let h = .5; h > .002; h /= 2) { const R0 = best.R; for (const d of [-h, h]) tryR(m33(turnAbout(mb.E[axis], d), R0)); }
  } else for (const R0 of cands) for (const q of [[1,0,0],[0,1,0],[0,0,1]]) for (const d of [0, 90, 180, 270]) for (const w of [0, 90, 180])   // a cube: its 24 turns
    tryR(m33(turnAbout(q, d), m33(turnAbout([1,0,0], w), R0)));
  if (!(best.e < .02)) return null;
  const R = best.R, t = [0, 1, 2].map(k => mb.c[k] - (R[3*k]*ma.c[0] + R[3*k+1]*ma.c[1] + R[3*k+2]*ma.c[2]));
  return [R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1];
}
// parts [{v, f}] of the assembly, bodies [{v, f, obj}] of the as-printed file -> per part {M: assembly -> print
// (4x4), obj: the file's object it prints in} or null if it isn't there. Each body is used once.
export function matchPrint(parts, bodies) {
  const mb = bodies.map(b => moments(b.v, b.f)), grids = [], used = new Set();
  return parts.map(p => { const ma = moments(p.v, p.f);
    for (let j = 0; j < bodies.length; j++) { if (used.has(j)) continue;
      const M = rigidMatch(p, bodies[j], ma, mb[j], grids[j] ||= vertexGrid(bodies[j].v));
      if (M) { used.add(j); return {M, obj: bodies[j].obj}; } }
    return null; });
}
