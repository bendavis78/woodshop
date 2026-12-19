// Mesh helpers: split an assembly into parts, find each part's box axes, and test which faces are exposed.
import {dot, cross, sub, norm} from '../../app/js/mat.js';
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

// How exposed each face of each part's box is: rays cast straight out of the face score 1 if they leave the
// assembly, 1/2 if they hit a part more than NEAR mm away, 0 if one sits right on the face.
// exposure[i][axis][0 = -, 1 = +].
const NEAR = 3;
export function exposures(parts) {
  const B = parts.map(p => bounds(p.v));
  return parts.map((p, i) => p.axes.map(ax => [-1, 1].map(sg => {
    const n = ax.d.map(x => x*sg), [a1, a2] = p.axes.filter(x => x !== ax), h = sg > 0 ? ax.max : -ax.min;
    let free = 0, N = 0;
    for (const s of [.2, .4, .6, .8]) for (const t of [.2, .4, .6, .8]) {
      const c1 = a1.min + s*a1.ext, c2 = a2.min + t*a2.ext;
      const o = [0,1,2].map(k => a1.d[k]*c1 + a2.d[k]*c2 + n[k]*(h + .3));
      let hit = Infinity;
      for (let j = 0; j < parts.length && hit > NEAR; j++) {
        if (j === i || !rayBox(o, n, B[j])) continue;
        const q = parts[j]; for (let t = 0; t < q.f.length && hit > NEAR; t += 3) hit = Math.min(hit, rayTri(o, n, q.v, q.f, t));
      }
      N++; free += hit === Infinity ? 1 : hit > NEAR ? .5 : 0;   // a part further off (a lid over a bottom) only half hides it
    }
    return free/N;
  })));
}

// A part's frame for one orientation: show face on axis nAxis (side nSign), grain along uAxis (direction uSign).
// The part's box is u in [0, L], v in [0, W], n in [-T, 0] (show face at n = 0); o is that box's origin in the world.
export function frameOf(axes, nAxis, nSign, uAxis, uSign) {
  const vAxis = 3 - nAxis - uAxis, A = axes;
  const n = A[nAxis].d.map(x => x*nSign), u = A[uAxis].d.map(x => x*uSign), v = cross(n, u);
  const vSign = Math.sign(dot(v, A[vAxis].d));
  const lo = (ax, s) => s > 0 ? A[ax].min : -A[ax].max, hi = (ax, s) => s > 0 ? A[ax].max : -A[ax].min;
  const cu = lo(uAxis, uSign), cv = lo(vAxis, vSign), cn = hi(nAxis, nSign);
  const o = [0,1,2].map(k => u[k]*cu + v[k]*cv + n[k]*cn);
  return {o, u, v, n, L: A[uAxis].ext, W: A[vAxis].ext, T: A[nAxis].ext, ax: {n: nAxis, u: uAxis, v: vAxis}, sg: {n: nSign, u: uSign, v: vSign}};
}
export const frameMat = F => [F.u[0], F.v[0], F.n[0], F.o[0], F.u[1], F.v[1], F.n[1], F.o[1], F.u[2], F.v[2], F.n[2], F.o[2], 0,0,0,1];   // world <- part box
