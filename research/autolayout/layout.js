// Laying an assembly out in the log.
//
// 1. Orient: each part's show face is on its thinnest axis, on the side that is most exposed in the assembly;
//    grain runs along its longest side unless a corner wrap needs it the other way.
// 2. Corners: two parts whose show faces meet at an outside corner, with the corner line across both parts' grain
//    at one end of each, can be cut one after the other from the same slab so the figure runs round the corner.
// 3. Chains: corners are taken greedily, heaviest first (corner length × how well each part's grain follows its
//    long side), as long as every part keeps one grain direction, each end of a part joins at most one corner,
//    and the chain still fits along the log. Each chain is laid flat: the point on the corner line lands on the
//    same slab spot from both parts (plus an optional corner gap).
// 4. Matching: chains or parts with the same shape go in consecutive slabs at the same spot (sequence-matched).
// 5. Slabs: units are packed along the log first-fit decreasing; every row sits on the pith line, so each part
//    gets a centred cathedral. Slabs are ordered by the depth their widest part prefers, and the stack is slid
//    through the log to the depth with the lowest cost, measured in the real log field.
//
// Cost per part (weighted by show-face area): outside the bark (a hard fail), pith closer than `clear`, pith off
// the part's centre line (lopsided figure), and how far the rings across half the face are from `archTarget`
// bands (too few looks plain, too many is the bullseye near the pith).
import {boardLB, inv4, m4, xf, T4, dot, cross, sub, norm} from '../../app/js/mat.js';
import {rhoAt, pithAt, meanBand, LOGR, LOGH} from '../../app/js/log.js';
import {bounds, frameOf, frameMat} from './mesh.js';

export const GDEF = {scale: .5, pith: 78, pitch: 4, yaw: 2, roll: 0, slide: 0, vp: 0, kerf: .4, gap: 0};
const MINALIGN = .6;
export const OPT = {clear: 4, margin: 1.5, archTarget: 4.5, rowGap: 4, tol: 1};

// ---------- orientation ----------
// A block is a chunky part (thickness at least half its width): it has no one face that carries the figure.
export const isBlock = p => { const e = p.axes.map(a => a.ext).sort((a, b) => a - b); return e[0] >= .5*e[1]; };
const vertical = d => Math.abs(d[2]) > .9;
export function autoOrient(parts, expo) {
  const all = parts.map(p => p.box), C = [0,1,2].map(k => (Math.min(...all.map(b => b.min[k])) + Math.max(...all.map(b => b.max[k])))/2);
  return parts.map((p, i) => {
    const A = p.axes, pc = [0,1,2].map(k => (p.box.min[k] + p.box.max[k])/2);
    const sc = (t, sg) => { const n = A[t].d.map(x => x*sg);
      // things stand on their bottoms: a face looking down is seldom seen
      return expo[i][t][sg > 0 ? 1 : 0] + (n[2] > .7 ? .15 : n[2] < -.7 ? -.6 : 0) + .05*Math.sign(dot(n, sub(pc, C))); };
    // panel: the show face is on the thinnest axis. Block: the best-seen face of any axis (usually the top).
    const cand = isBlock(p) ? [0,1,2] : [[0,1,2].sort((a, b) => A[a].ext - A[b].ext)[0]];
    let best = null;
    for (const t of cand) for (const sg of [1, -1]) { const v = sc(t, sg) + (isBlock(p) ? .1*A[t].ext/Math.max(...A.map(a => a.ext)) : 0); if (!best || v > best.v + 1e-9) best = {v, t, sg}; }
    // grain along the longest remaining side; on a near tie, lying down rather than standing up
    const rest = [0,1,2].filter(k => k !== best.t).sort((a, b) => A[b].ext - A[a].ext);
    let uAxis = rest[0]; if (A[rest[1]].ext > .98*A[rest[0]].ext && vertical(A[rest[0]].d)) uAxis = rest[1];
    return {nAxis: best.t, nSign: best.sg, uAxis};
  });
}
// orientation = auto guess with the user's overrides on top ({nAxis, nSign} and/or {uAxis})
export function mergeOrient(auto, over = {}) {
  return auto.map((a, i) => {
    const o = over[i] || {}, nAxis = o.nAxis ?? a.nAxis, nSign = o.nSign ?? a.nSign;
    let uAxis = o.uAxis ?? a.uAxis, uLock = o.uAxis != null && o.uAxis !== nAxis;
    if (uAxis === nAxis) { uAxis = [0,1,2].find(k => k !== nAxis && k !== a.nAxis) ?? (nAxis + 1) % 3; uLock = false; }
    return {nAxis, nSign, uAxis, uLock};
  });
}

// ---------- corners ----------
export function findCorners(parts, ori, tol = OPT.tol) {
  const E = [];
  for (let i = 0; i < parts.length; i++) for (let j = i+1; j < parts.length; j++) {
    const A = parts[i], B = parts[j], bA = A.box, bB = B.box;
    const lo = [0,1,2].map(k => Math.max(bA.min[k], bB.min[k]) - tol), hi = [0,1,2].map(k => Math.min(bA.max[k], bB.max[k]) + tol);
    if (lo.some((x, k) => x > hi[k])) continue;
    const fa = face(A, ori[i]), fb = face(B, ori[j]), k = dot(fa.n, fb.n);
    if (Math.abs(k) > .3) continue;
    const e = norm(cross(fa.n, fb.n)), c = lo.map((x, q) => (x + hi[q])/2);
    const ra = fa.h - dot(fa.n, c), rb = fb.h - dot(fb.n, c), det = 1 - k*k, al = (ra - k*rb)/det, be = (rb - k*ra)/det;
    const off = [0,1,2].map(q => al*fa.n[q] + be*fb.n[q]), xc = [0,1,2].map(q => c[q] + off[q]);
    if (Math.hypot(...off) > Math.max(A.axes[ori[i].nAxis].ext, B.axes[ori[j].nAxis].ext) + 6) continue;
    let emin = Infinity, emax = -Infinity;
    for (let m = 0; m < 8; m++) { const s = dot(e, [m & 1 ? hi[0] : lo[0], m & 2 ? hi[1] : lo[1], m & 4 ? hi[2] : lo[2]]); emin = Math.min(emin, s); emax = Math.max(emax, s); }
    const len = emax - emin - 2*tol;
    const sa = side(A, ori[i], e, xc), sb = side(B, ori[j], e, xc); if (!sa || !sb) continue;
    if (len < .3*Math.min(sa.along, sb.along)) continue;
    if (Math.min(sa.align, sb.align) < MINALIGN) continue;   // grain across a long part: weak and looks wrong
    // order A -> B: A's u points at the corner, B's away from it; the slab only folds if both v agree
    const uA = A.axes[sa.g].d.map(x => x*(sa.end === 'max' ? 1 : -1)), uB = B.axes[sb.g].d.map(x => x*(sb.end === 'min' ? 1 : -1));
    if (dot(cross(fa.n, uA), cross(fb.n, uB)) < .8) continue;
    E.push({a: i, b: j, xc, e, len, ga: sa.g, endA: sa.end, gb: sb.g, endB: sb.end, w: len*sa.align*sb.align});
  }
  return E;
}
const face = (p, o) => { const ax = p.axes[o.nAxis]; return {n: ax.d.map(x => x*o.nSign), h: o.nSign > 0 ? ax.max : -ax.min}; };
function side(p, o, e, xc) {   // which in-plane axis crosses the corner line, and which end of it the corner is at
  const ins = [0,1,2].filter(k => k !== o.nAxis), g = ins.find(k => Math.abs(dot(p.axes[k].d, e)) < .26), w = ins.find(k => k !== g);
  if (g == null || Math.abs(dot(p.axes[w].d, e)) < .96) return null;
  const ax = p.axes[g], s = dot(ax.d, xc), dmin = Math.abs(s - ax.min), dmax = Math.abs(s - ax.max), tol = Math.min(.3*ax.ext, 25) + 1;
  if (Math.min(dmin, dmax) > tol) return null;
  return {g, end: dmin < dmax ? 'min' : 'max', align: ax.ext/Math.max(ax.ext, p.axes[w].ext), along: p.axes[w].ext};
}

// ---------- chains -> strips ----------
// A strip is a rigid run of parts cut one after another from a slab: members [{i, F, u0, v0}] in strip coords.
export function buildStrips(parts, ori, edges, g, Lmax) {
  // Which corners to wrap: with few corners try every allowed set, otherwise greedy runs from several starting
  // orders. Keep the set with the most corner weight, counting a chain with a twin (to sequence-match) half again.
  const sorted = [...edges].sort((x, y) => y.w - x.w), tries = [];
  if (sorted.length <= 16) {
    const pick = (k, cur) => { if (k === sorted.length) { tries.push(cur); return; }
      const r = greedy(parts, ori, [...cur, sorted[k]], g, Lmax);
      if (r.taken.length === cur.length + 1) pick(k + 1, [...cur, sorted[k]]);
      pick(k + 1, cur); };
    pick(0, []);
  } else { tries.push(sorted); for (const e of sorted.slice(0, 40)) tries.push([e, ...sorted.filter(x => x !== e)]); }
  let best = null;
  for (const order of tries) {
    const r = greedy(parts, ori, order, g, Lmax);
    let score = r.taken.reduce((s, e) => s + e.w, 0);
    const ch = r.strips.filter(s => s.members.length > 1), w = s => s.members.slice(1).reduce((a, m) => a + m.via.w, 0);
    ch.forEach((s, k) => { if (ch.some((t, j) => j < k && sameStrip(s, t))) score += .5*w(s); });
    if (!best || score > best.score + 1e-9) best = {...r, score};
  }
  return best;
}
function greedy(parts, ori, order, g, Lmax) {
  const N = parts.length, grain = ori.map(o => o.uLock ? o.uAxis : null), used = parts.map(() => ({min: null, max: null}));
  const par = [...Array(N).keys()], find = a => par[a] === a ? a : (par[a] = find(par[a]));
  const ext = (i, gr) => parts[i].axes[gr ?? ori[i].uAxis].ext;
  const taken = [];
  for (const e of order) {
    const {a, b} = e;
    if ((grain[a] ?? e.ga) !== e.ga || (grain[b] ?? e.gb) !== e.gb) continue;
    if (used[a][e.endA] || used[b][e.endB]) continue;
    const ra = find(a), rb = find(b); if (ra === rb) continue;
    let len = 0; for (let i = 0; i < N; i++) { const r = find(i); if (r === ra || r === rb) len += ext(i, i === a ? e.ga : i === b ? e.gb : grain[i]); }
    if (len > Lmax) continue;
    grain[a] = e.ga; grain[b] = e.gb; used[a][e.endA] = e; used[b][e.endB] = e; par[ra] = rb; taken.push(e);
  }
  const comps = new Map(); for (let i = 0; i < N; i++) { const r = find(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i); }
  const strips = [];
  for (const mem of comps.values()) {
    const ends = mem.filter(i => !used[i].min || !used[i].max);
    let s = chain(parts, ori, used, grain, ends[0], g);
    if (mem.length > 1 && s.members[0].F.v[2] < -.3) s = chain(parts, ori, used, grain, ends[ends.length-1], g);
    strips.push(s);
  }
  return {strips, taken};
}
function chain(parts, ori, used, grain, start, g) {
  const out = []; let cur = start, entry = null, prev = null, via = null;
  for (;;) {
    const exit = entry == null ? (used[cur].max ? 'max' : used[cur].min ? 'min' : null) : (entry === 'min' ? 'max' : 'min');
    const o = ori[cur], gr = grain[cur] ?? o.uAxis;
    let uSign = entry != null ? (entry === 'min' ? 1 : -1) : exit ? (exit === 'max' ? 1 : -1) : 1;
    let F = frameOf(parts[cur].axes, o.nAxis, o.nSign, gr, uSign);
    if (!exit && entry == null && F.v[2] < -.5) F = frameOf(parts[cur].axes, o.nAxis, o.nSign, gr, -1);   // a lone part: figure upright
    let u0 = 0, v0 = 0;
    if (prev) { const x = via.xc, A = prev.F, pa = sub(x, A.o), pb = sub(x, F.o);
      u0 = prev.u0 + dot(pa, A.u) - dot(pb, F.u) + (g.gap || 0); v0 = prev.v0 + dot(pa, A.v) - dot(pb, F.v); }
    const m = {i: cur, F, u0, v0, via}; out.push(m);
    const e = exit && used[cur][exit]; if (!e || !entry && out.length > 1) break;
    if (out.length > parts.length) break;
    prev = m; via = e; const nx = e.a === cur ? e.b : e.a; entry = e.a === cur ? e.endB : e.endA; cur = nx;
  }
  const u = Math.min(...out.map(m => m.u0)), v = Math.min(...out.map(m => m.v0));
  for (const m of out) { m.u0 -= u; m.v0 -= v; }
  return {members: out, L: Math.max(...out.map(m => m.u0 + m.F.L)), W: Math.max(...out.map(m => m.v0 + m.F.W)), T: Math.max(...out.map(m => m.F.T)),
    area: out.reduce((s, m) => s + m.F.L*m.F.W, 0)};
}
// ---------- rigid groups ----------
// Parts that touch face to face (blocks, or panels showing the same way: a glue-up) can be cut as one piece, as they
// sit in the assembly, so the figure runs across every joint. Members get n0 <= 0: how far their face sits under
// the group's. Only lone parts (not in a wrap chain) are grouped, and only if the group still fits in the log.
function contact(A, B, tol) {
  const lo = [0,1,2].map(k => Math.max(A.box.min[k], B.box.min[k]) - tol), hi = [0,1,2].map(k => Math.min(A.box.max[k], B.box.max[k]) + tol);
  if (lo.some((x, k) => x > hi[k])) return false;
  const ov = lo.map((x, k) => hi[k] - x), sz = k => Math.min(A.box.max[k] - A.box.min[k], B.box.max[k] - B.box.min[k]);
  return ov.filter((x, k) => x >= .25*sz(k) && x > 2*tol).length >= 2;   // a face, not an edge or a corner
}
const parallelAxes = (A, B) => A.axes.every(a => B.axes.some(b => Math.abs(dot(a.d, b.d)) > .99));
function rigidGroups(parts, strips, Lmax, Rmax, C, tol = .6) {
  const lone = strips.filter(s => s.members.length === 1), F = new Map(lone.map(s => [s.members[0].i, s.members[0].F]));
  const ids = [...F.keys()], par = new Map(ids.map(i => [i, i])), find = a => par.get(a) === a ? a : (par.set(a, find(par.get(a))), par.get(a));
  for (const i of ids) for (const j of ids) if (i < j) {
    const A = parts[i], B = parts[j], ok = isBlock(A) && isBlock(B) ? parallelAxes(A, B)
      : !isBlock(A) && !isBlock(B) && dot(F.get(i).n, F.get(j).n) > .95 && Math.abs(dot(F.get(i).u, F.get(j).u)) > .99;
    if (ok && contact(A, B, tol)) par.set(find(i), find(j));
  }
  const comps = new Map(); for (const i of ids) { const r = find(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i); }
  const out = strips.filter(s => s.members.length > 1);
  for (const mem of comps.values()) {
    const g = mem.length > 1 && groupStrip(parts, mem, F, C);
    if (g && g.L <= Lmax && Math.hypot(g.W/2, g.T) <= .95*Rmax) out.push(g); else for (const i of mem) out.push(lone.find(s => s.members[0].i === i));
  }
  return out;
}
function groupStrip(parts, mem, F, C) {
  const vol = i => parts[i].axes.reduce((p, a) => p*a.ext, 1), ref = [...mem].sort((a, b) => vol(b) - vol(a))[0], D = parts[ref].axes.map(a => a.d);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const i of mem) for (const a of parts[i].axes) { const k = D.findIndex(d => Math.abs(dot(d, a.d)) > .99), sg = Math.sign(dot(D[k], a.d));
    lo[k] = Math.min(lo[k], sg > 0 ? a.min : -a.max); hi[k] = Math.max(hi[k], sg > 0 ? a.max : -a.min); }
  const ext = hi.map((x, k) => x - lo[k]);
  let n, u;
  if (!isBlock(parts[ref])) { n = F.get(ref).n; u = F.get(ref).u; }
  else {   // orient the group like one block: show face across its thinnest side (up if it can), grain along its longest
    const t0 = [0,1,2].sort((a, b) => ext[a] - ext[b])[0], t = [0,1,2].find(k => vertical(D[k]) && ext[k] <= 1.02*ext[t0]) ?? t0, c = [0,1,2].map(k => (lo[k] + hi[k])/2), gc = [0,1,2].map(q => D.reduce((s, d, k) => s + d[q]*c[k], 0));
    n = D[t].map(x => x*(Math.abs(D[t][2]) > .7 ? Math.sign(D[t][2]) : Math.sign(dot(D[t], sub(gc, C)) || 1)));
    const rest = [0,1,2].filter(k => k !== t).sort((a, b) => ext[b] - ext[a]);
    let ua = rest[0]; if (ext[rest[1]] > .98*ext[rest[0]] && vertical(D[rest[0]])) ua = rest[1];
    u = D[ua].map(x => x*(D[ua].reduce((a, b) => a + b, 0) < 0 ? -1 : 1));
  }
  const members = mem.map(i => { const A = parts[i].axes, ax = d => A.findIndex(a => Math.abs(dot(a.d, d)) > .99);
    const na = ax(n), ua = ax(u), Fm = frameOf(A, na, Math.sign(dot(A[na].d, n)), ua, Math.sign(dot(A[ua].d, u)));
    return {i, F: Fm, u0: dot(Fm.o, Fm.u), v0: dot(Fm.o, Fm.v), n0: dot(Fm.o, Fm.n), via: null}; });
  const mu = Math.min(...members.map(m => m.u0)), mv = Math.min(...members.map(m => m.v0)), mn = Math.max(...members.map(m => m.n0));
  for (const m of members) { m.u0 -= mu; m.v0 -= mv; m.n0 -= mn; }
  return {members, group: true, L: Math.max(...members.map(m => m.u0 + m.F.L)), W: Math.max(...members.map(m => m.v0 + m.F.W)),
    T: Math.max(...members.map(m => m.F.T - m.n0)), area: members.reduce((s, m) => s + m.F.L*m.F.W, 0)};
}

const near = (a, b, t = .6) => Math.abs(a - b) <= t;
export const sameStrip = (a, b) => a.members.length === b.members.length && a.members.every((m, k) => { const n = b.members[k];
  return near(m.F.L, n.F.L) && near(m.F.W, n.F.W) && near(m.F.T, n.F.T) && near(m.u0, n.u0) && near(m.v0, n.v0) && near(m.n0 || 0, n.n0 || 0); });

// ---------- measuring a part in the log ----------
const sampleCache = new WeakMap();
export function samples(part, F) {
  let byF = sampleCache.get(part); if (!byF) sampleCache.set(part, byF = new Map());
  const key = F.u.map(x => x.toFixed(3)).join() + F.n.map(x => x.toFixed(3)).join() + F.o.map(x => x.toFixed(2)).join();
  if (byF.has(key)) return byF.get(key);
  const Mi = inv4(frameMat(F)), v = part.v, nv = v.length/3, st = Math.max(1, Math.floor(nv/240)), hull = [];
  for (let i = 0; i < nv; i += st) hull.push(xf(Mi, [v[3*i], v[3*i+1], v[3*i+2]]));
  for (const [x, y, z] of [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]]) hull.push([x*F.L, y*F.W, -z*F.T]);   // the box corners (conservative)
  const grid = [], nu = Math.min(16, Math.max(3, Math.ceil(F.L/10) + 1)), nw = Math.min(10, Math.max(3, Math.ceil(F.W/10) + 1));
  for (const dn of [0, .5, 1]) for (let a = 0; a < nu; a++) for (let b = 0; b < nw; b++) grid.push([F.L*a/(nu-1), F.W*b/(nw-1), -F.T*dn]);
  const s = {hull, grid}; byF.set(key, s); return s;
}
// log <- part box, for a part whose box origin sits at (u0, v0) on a slab whose face is r mm from the pith
export const partToLog = (r, u0, v0, g) => m4(inv4(boardLB(r, g.vp, g.slide, g)), T4([u0, v0, 0]));
export function measure(part, F, r, u0, v0, g, L, opt = OPT) {
  const S = samples(part, F), M = partToLog(r, u0, v0, g), k = g.scale, band = meanBand(L)*k;
  let over = 0, dp = Infinity;
  for (const s of S.hull) { const p = xf(M, s), rho = rhoAt(L, p[0], p[1], p[2]);
    over = Math.max(over, (rho - LOGR)*k + opt.margin, (Math.abs(p[2]) - LOGH)*k + opt.margin); }
  for (const s of S.grid) { const p = xf(M, s); dp = Math.min(dp, rhoAt(L, p[0], p[1], p[2])*k); }
  const pc = xf(M, [F.L/2, F.W/2, 0]), [px, py] = pithAt(L, pc[2]), q = xf(inv4(M), [px, py, pc[2]]);
  const dv = q[1] - F.W/2, depth = -q[2], half = F.W/2;
  const arch = (Math.hypot(depth, half) - Math.abs(depth))/band;
  // a narrow part can't show many bands without sitting on the pith: aim for what it can show just clear of it
  // and a wide one can't show few without leaving the log: aim for what it shows as deep as it still fits
  const dc = opt.clear + 2, Rk = LOGR*k - opt.margin, dm = Math.sqrt(Math.max(Rk*Rk - half*half, 0));
  const target = Math.max(.5, Math.min(opt.archTarget, (Math.hypot(dc, half) - dc)/band), (Math.hypot(dm, half) - dm)/band);
  const cOver = over > 0 ? 50 + 100*over : 0, cPith = dp < opt.clear ? 10 + 20*(1 - dp/opt.clear) : 0;
  const cCen = Math.min(1, (dv/half)**2), cArch = .5*Math.log(Math.max(arch, .2)/target)**2;
  return {over: Math.max(over, 0), pith: dp, dv, depth, arch, cost: cOver + cPith + cCen + cArch, c: {out: cOver, pith: cPith, centre: cCen, arch: cArch}};
}

// ---------- placement maths shared with the renderer ----------
// world <- log for one part. pl = {slab, u, v, F}; nudge = {du, dv, dr}
export function slabR(layout, g, s) { return g.pith + layout.slabs[s].off; }
export function placement(pl, layout, g, nudge = {}) {
  const r = slabR(layout, g, pl.slab) + (pl.n || 0) + (nudge.dr || 0);
  return m4(m4(frameMat(pl.F), T4([-(pl.u + (nudge.du || 0)), -(pl.v + (nudge.dv || 0)), 0])), boardLB(r, g.vp, g.slide, g));
}

// ---------- the whole layout ----------
export function autoLayout(parts, ori, g0, L, opt = OPT) {
  const g = {...GDEF, ...g0, vp: 0, slide: 0}, k = g.scale, Lmax = 2*LOGH*k*Math.cos(g.pitch*Math.PI/180) - 12;
  const edges = findCorners(parts, ori, opt.tol);
  const {strips: chains, taken} = buildStrips(parts, ori, edges, g, Lmax);
  const Rk = LOGR*k - opt.margin, allB = parts.map(p => p.box), C = [0,1,2].map(q => (Math.min(...allB.map(b => b.min[q])) + Math.max(...allB.map(b => b.max[q])))/2);
  const strips = rigidGroups(parts, chains, Lmax, Rk, C);
  // units: groups of matching strips
  const units = [];
  // (only big strips, that get a slab to themselves anyway; at most 4 to a group. Small repeats go in rows.)
  for (const s of strips.sort((a, b) => b.area - a.area)) {
    const u = s.L > .4*Lmax && units.find(u => u.strips.length < 4 && sameStrip(u.strips[0], s));
    if (u) u.strips.push(s); else units.push({strips: [s]}); }
  // pack: matched units get one slab per strip; singles go first-fit along existing rows
  const slabs = [], warn = [];
  for (const un of units) {
    const s0 = un.strips[0];
    if (s0.L > Lmax) warn.push(`${names(parts, s0)} is ${s0.L.toFixed(0)} mm long; the log gives ${Lmax.toFixed(0)} mm. Raise the scale.`);
    if (un.strips.length > 1) { const blk = {}; for (const s of un.strips) slabs.push({thk: s.T, items: [s], blk}); continue; }
    const fit = slabs.find(sl => !sl.blk && sl.thk >= s0.T - .01 && sl.thk - s0.T < 2 && sl.items.reduce((a, s) => a + s.L + opt.rowGap, 0) + s0.L <= Lmax);
    if (fit) fit.items.push(s0); else slabs.push({thk: s0.T, items: [s0]});
  }
  // each slab's preferred face depth: the arch target for its widest item, within the chord
  const band = meanBand(L)*k, a = opt.archTarget*band, R = LOGR*k*(1 - 3*Math.abs(L.H[1]||0)) - opt.margin;
  for (const sl of slabs) { const W = Math.max(...sl.items.map(s => s.W)), h = W/2;
    sl.pref = Math.max(opt.clear + sl.thk, Math.min((h*h - a*a)/(2*a), Math.sqrt(Math.max(R*R - h*h, 0)) - 4)); }
  // blocks (matched slabs stay together), ordered by preferred depth; both sides of the pith if the stack is deep
  const blocks = []; for (const sl of slabs) { const b = sl.blk && blocks.find(b => b[0].blk === sl.blk); if (b) b.push(sl); else blocks.push([sl]); }
  blocks.sort((x, y) => x[0].pref - y[0].pref);
  const thick = b => b.reduce((s, sl) => s + sl.thk + g.kerf, 0), cap = R - opt.clear - 8, widest = b => Math.max(...b.flatMap(s => s.items.map(i => i.W)));
  // two ways to split the blocks between the sides of the pith: all outside unless the stack is too deep (widest
  // first), or balanced on both sides (nearest the pith first, so thin parts get the curved rings there)
  const splits = [];
  { const side = {1: [], [-1]: []}; let tp = 0, tn = 0;
    for (const b of [...blocks].sort((x, y) => widest(y) - widest(x))) {
      if (tp + thick(b) <= cap || tp <= tn) { side[1].push(b); tp += thick(b); } else { side[-1].push(b); tn += thick(b); } }
    splits.push(side); }
  if (blocks.length > 1) { const side = {1: [], [-1]: []}; let tp = 0, tn = 0;
    for (const b of blocks) { if (tp <= tn) { side[1].push(b); tp += thick(b); } else { side[-1].push(b); tn += thick(b); } }
    splits.push(side); }
  // rows: items one after another along the log, centred on the log's middle and on the pith line
  const items = [];
  for (const sl of slabs) { const tot = sl.items.reduce((a, s) => a + s.L, 0) + opt.rowGap*(sl.items.length - 1); let u = -tot/2;
    for (const s of sl.items) { items.push({sl, s, u}); u += s.L + opt.rowGap; } }
  // + side: slab i's face at r_i; the next slab starts kerf beyond it and its face is its thickness further on
  const rs = (blocks, sg, base) => { const out = []; let d = base;
    blocks.flat().forEach((sl, i, all) => { if (i) d += g.kerf + (sg > 0 ? sl.thk : all[i-1].thk); out.push(sg*d); }); return out; };
  const sideCost = (bl, sg, base) => { const R_ = rs(bl, sg, base), f = bl.flat(); f.forEach((sl, i) => sl.r = R_[i]);
    let c = 0, w = 0; for (const it of items) if (f.includes(it.sl)) for (const m of it.s.members) {
      const ar = m.F.L*m.F.W; c += ar*measure(parts[m.i], m.F, it.sl.r + (m.n0 || 0), it.u + m.u0, m.v0 - it.s.W/2, g, L, opt).cost; w += ar; }
    return {c: w ? c/w : 0, sum: c, w}; };
  const solveSide = (bl, sg) => {   // slide the side's stack through the log, then try swapping neighbours
    const scan = bl => { let bb = null; const first = bl[0][0];
      const b0 = sg > 0 ? first.thk : 0; for (let base = b0; base <= Math.max(R, b0 + 20); base += 2) { const c = sideCost(bl, sg, base); if (!bb || c.c < bb.c) bb = {...c, base}; }
      for (let base = bb.base - 2; base <= bb.base + 2; base += .25) { const c = sideCost(bl, sg, base); if (c.c < bb.c) bb = {...c, base}; }
      return bb; };
    let cur = scan(bl);
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i + 1 < bl.length; i++) {
      const t = [...bl]; [t[i], t[i+1]] = [t[i+1], t[i]]; const c = scan(t); if (c.c < cur.c - 1e-6) { bl = t; cur = c; } }
    return {bl, ...cur}; };
  let best = null;
  for (const side of splits) {
    const res = {}; let sum = 0, w = 0;
    for (const sg of [1, -1]) if (side[sg].length) { res[sg] = solveSide(side[sg], sg); sum += res[sg].sum; w += res[sg].w; }
    const c = w ? sum/w : 0; if (!best || c < best.c - 1e-6) best = {c, res};
  }
  for (const sg of [1, -1]) { const r = best.res[sg]; if (r) sideCost(r.bl, sg, r.base); best[sg] = r?.bl; }
  // output: slabs sorted by depth, labelled A, B, ... from the pith outwards on the + side
  const outSl = [...(best[-1] || []).flat().reverse(), ...(best[1] || []).flat()];
  const base = (best[1] || best[-1]).flat()[0].r;
  const layout = {slabs: outSl.map(sl => ({off: sl.r - base, thk: sl.thk})), place: {}, pith: base,
    chains: strips.filter(s => s.members.length > 1 && !s.group).map(s => s.members.map(m => m.i)),
    groups: strips.filter(s => s.group).map(s => s.members.map(m => m.i)),
    matched: units.filter(u => u.strips.length > 1).map(u => u.strips.map(s => s.members.map(m => m.i))), warn,
    corners: taken.length};
  for (const it of items) for (const m of it.s.members)
    layout.place[m.i] = {slab: outSl.indexOf(it.sl), u: it.u + m.u0, v: m.v0 - it.s.W/2, n: m.n0 || 0, F: m.F};
  // say so when a part could not be placed well
  for (const [i, pl] of Object.entries(layout.place)) {
    const m = measure(parts[i], pl.F, pl.n + base + layout.slabs[pl.slab].off, pl.u, pl.v, {...g, pith: base}, L, opt), nm = parts[i].name;
    if (m.over > 0) warn.push(`${nm} sticks out of the log by ${m.over.toFixed(1)} mm: raise the scale.`);
    else if (m.pith < opt.clear) warn.push(`${nm} is too big to cut clear of the pith: raise the scale.`); }
  return {layout, g: {pith: base, vp: 0, slide: 0}, edges};
}
const names = (parts, s) => s.members.map(m => parts[m.i].name).join(' + ');

// ---------- report: the same numbers for any layout (auto or hand-made) ----------
export function report(parts, layout, g, L, nudges = {}, opt = OPT) {
  const per = parts.map((p, i) => { const pl = layout.place[i]; if (!pl) return null; const n = nudges[i] || {};
    return measure(p, pl.F, slabR(layout, g, pl.slab) + (pl.n || 0) + (n.dr || 0), pl.u + (n.du || 0), pl.v + (n.dv || 0), g, L, opt); });
  let c = 0, w = 0; per.forEach((m, i) => { if (!m) return; const F = layout.place[i].F, a = F.L*F.W; c += a*m.cost; w += a; });
  const cost = w ? c/w : 0;
  // corners: where the show faces of two parts meet, does the corner line come from one spot in the log?
  const ori = parts.map((p, i) => { const F = layout.place[i]?.F; return F ? {nAxis: F.ax.n, nSign: F.sg.n} : null; });
  const P = parts.map((p, i) => layout.place[i] && inv4(placement(layout.place[i], layout, g, nudges[i])));
  const corners = [];
  const idx = parts.map((_, i) => i).filter(i => ori[i]);
  const E = findCorners(idx.map(i => parts[i]), idx.map(i => ori[i]));
  for (const e of E) { const a = idx[e.a], b = idx[e.b], pa = xf(P[a], e.xc), pb = xf(P[b], e.xc);
    corners.push({a, b, len: e.len, off: Math.hypot(pa[0]-pb[0], pa[1]-pb[1], pa[2]-pb[2])*g.scale}); }
  // sequence-matched pairs: same box, consecutive slabs, same spot
  const matched = [];
  for (const i of idx) for (const j of idx) if (i < j) { const A = layout.place[i], B = layout.place[j];
    if (A.slab !== B.slab && near(A.F.L, B.F.L) && near(A.F.W, B.F.W) && near(A.F.T, B.F.T) && near(A.u, B.u, 1) && near(A.v, B.v, 1)
      && Math.abs(slabR(layout, g, A.slab) - slabR(layout, g, B.slab)) <= Math.max(A.F.T, B.F.T) + 2*g.kerf + 1) matched.push([i, j]); }
  const used = new Set(Object.values(layout.place).map(p => p.slab));
  return {per, cost, score: Math.round(100*Math.exp(-cost)), corners, wraps: corners.filter(c => c.off < 1).length,
    matched, slabs: used.size, outside: per.filter(m => m && m.over > 0).length, pith: per.filter(m => m && m.pith < opt.clear).length};
}
