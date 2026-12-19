// Move and rotate handles for the log view, after PrusaSlicer's: drawn on a 2D canvas over the WebGL one, in CSS
// pixels. Axes are the log view frame's: 0 along (red), 1 across (green), 2 up (blue).
import {invFull} from './render.js';
import {dot, sub, add, scl, norm} from './mat.js';

export const AXC = ['#ef3d55', '#93d10c', '#2f86f6'];
const E = [[1,0,0], [0,1,0], [0,0,1]];
export const SNAP_SPOKE = 45, SNAP_TICK = 5;   // degrees: inside the ring (the spokes), on the scale (the ticks)
const TICK = 12, TOOTH = 7;                    // px: long and short scale ticks outside the ring

// screen <-> view frame for the last drawn view
export function viewOf(v, el) {
  const W = el.clientWidth || 1, H = el.clientHeight || 1, V = v.V, Vi = invFull(V);
  const P = p => { const r = i => V[4*i]*p[0] + V[4*i+1]*p[1] + V[4*i+2]*p[2] + V[4*i+3], w = r(3);
    return [(r(0)/w + 1)/2*W, (1 - r(1)/w)/2*H]; };
  const un = (nx, ny, z) => { const p = [nx, ny, z, 1], o = [0,1,2,3].map(i => Vi[4*i]*p[0] + Vi[4*i+1]*p[1] + Vi[4*i+2]*p[2] + Vi[4*i+3]*p[3]);
    return o.slice(0, 3).map(t => t/o[3]); };
  const ray = (x, y) => { const nx = x/W*2 - 1, ny = 1 - y/H*2, a = un(nx, ny, -1), b = un(nx, ny, 1); return {o: a, d: norm(sub(b, a))}; };
  const s = norm([V[0], V[1], V[2]]);
  const ppm = c => { const a = P(add(c, s)), b = P(c); return Math.hypot(a[0] - b[0], a[1] - b[1]); };   // pixels per mm at c
  return {P, ray, f: v.f, ppm, W, H};
}

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segDist(p, a, b) { const vx = b[0] - a[0], vy = b[1] - a[1], l = vx*vx + vy*vy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0])*vx + (p[1] - a[1])*vy)/l)); return Math.hypot(p[0] - a[0] - t*vx, p[1] - a[1] - t*vy); }
function hull(pts) {   // convex hull (monotone chain)
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length > 1 && cr(lo[lo.length-2], lo[lo.length-1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length > 1 && cr(hi[hi.length-2], hi[hi.length-1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
function inPoly(p, poly) { let a = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi)*(p[1] - yi)/(yj - yi) + xi) a = !a; }
  return a; }
const polyDist = (p, poly) => inPoly(p, poly) ? 0 : Math.min(...poly.map((q, i) => segDist(p, q, poly[(i + 1) % poly.length])));
const ringPt = (c, j, R, th) => add(c, add(scl(E[(j+1)%3], R*Math.cos(th)), scl(E[(j+2)%3], R*Math.sin(th))));

// a cone on screen: base centre B, unit direction a, length and base radius in mm
function cone(G, B, a, len, r) {
  const p = Math.abs(a[0]) < .9 ? [1,0,0] : [0,1,0], u = norm([a[1]*p[2]-a[2]*p[1], a[2]*p[0]-a[0]*p[2], a[0]*p[1]-a[1]*p[0]]);
  const w = [a[1]*u[2]-a[2]*u[1], a[2]*u[0]-a[0]*u[2], a[0]*u[1]-a[1]*u[0]], T = add(B, scl(a, len)), base = [];
  for (let i = 0; i < 24; i++) { const t = i/24*2*Math.PI; base.push(G.P(add(B, add(scl(u, r*Math.cos(t)), scl(w, r*Math.sin(t)))))); }
  return {B2: G.P(B), T2: G.P(T), base, hull: hull([...base, G.P(T)]), away: dot(a, G.f) > 0};
}
const tangent = (j, th) => add(scl(E[(j+1)%3], -Math.sin(th)), scl(E[(j+2)%3], Math.cos(th)));
// a ring's grabber: the dot, and a cone each way along the ring
function grabber(G, c, j, R, th, k) {
  const p = ringPt(c, j, R, th), t = tangent(j, th);
  return {g2: G.P(p), cones: [1, -1].map(sg => cone(G, add(p, scl(t, sg*6*k)), scl(t, sg), 20*k, 7.5*k))};
}

// the handles' shapes on screen. sel = {c, half}: the selection's centre and half sizes (mm)
export function layout(G, mode, sel) {
  const {c, half} = sel, k = 1/G.ppm(c), c2 = G.P(c);
  if (mode === 'move') return {mode, c, c2, k, arrows: [0,1,2].map(j => {
    const a = E[j]; if (Math.abs(dot(a, G.f)) > .96) return null;   // pointing at the eye: can't be dragged
    return {j, ...cone(G, add(c, scl(a, half[j] + 26*k)), a, 22*k, 8*k)}; })};
  const R = Math.max(Math.hypot(...half) + 14*k, 46*k);
  return {mode, c, c2, k, R, rings: [0,1,2].map(j => {
    const pts = []; for (let i = 0; i <= 96; i++) pts.push(G.P(ringPt(c, j, R, i/96*2*Math.PI)));
    // each ring's grabber has its own axis (rings meet on the others), on the near side
    const best = dot(E[(j+1)%3], G.f) > 0 ? Math.PI : 0;
    return {j, pts, gth: best, ...grabber(G, c, j, R, best, k)}; })};
}

// which handle is at (x, y): {j} or null
export function hit(L, x, y, tol = 7) {
  const p = [x, y]; let best = null, bd = tol;
  if (L.mode === 'move') { for (const a of L.arrows) if (a) { const d = Math.min(polyDist(p, a.hull), segDist(p, a.B2, a.T2) - 6);
    if (d < bd) { bd = d; best = {j: a.j}; } } return best; }
  for (const r of L.rings) { let d = Math.min(d2(p, r.g2) - 8, ...r.cones.map(q => polyDist(p, q.hull)));
    for (let i = 0; i < r.pts.length - 1; i++) d = Math.min(d, segDist(p, r.pts[i], r.pts[i+1]));
    if (d < bd) { bd = d; best = {j: r.j}; } }
  return best;
}

// move: where along axis j through c the pointer's ray passes nearest (mm from c)
export function axisParam(G, c, j, x, y) {
  const {o, d} = G.ray(x, y), a = E[j], b = dot(a, d), w0 = sub(c, o), den = 1 - b*b;
  if (den < 1e-6) return null;
  return (b*dot(d, w0) - dot(a, w0))/den;
}
// rotate: the pointer's angle about axis j in the ring's plane, and its distance from c (mm); null when the
// plane is seen edge on
export function ringAngle(G, c, j, x, y) {
  const {o, d} = G.ray(x, y), a = E[j], den = dot(d, a); if (Math.abs(den) < .17) return null;
  const q = sub(add(o, scl(d, dot(sub(c, o), a)/den)), c), u = dot(q, E[(j+1)%3]), w = dot(q, E[(j+2)%3]);
  return {th: Math.atan2(w, u), len: Math.hypot(u, w)};
}
// a ring seen edge on is turned by dragging along it: the ring point nearest the pointer, and the screen motion
// (px) per radian there
export function ringNearest(L, j, x, y) { const r = L.rings[j]; let bi = 0, bd = Infinity;
  r.pts.forEach((p, i) => { const d = d2(p, [x, y]); if (d < bd) { bd = d; bi = i; } }); return bi/96*2*Math.PI; }
export function ringTangent(G, c, j, R, th) { const a = G.P(ringPt(c, j, R, th - .01)), b = G.P(ringPt(c, j, R, th + .01)); return [(b[0] - a[0])/.02, (b[1] - a[1])/.02]; }
// PrusaSlicer's snapping: on the spokes (a third to two thirds of the radius) to 45°, on the scale to 5°
export function snapTurn(dth, len, R, k) {
  const step = len >= R/3 && len <= 2*R/3 ? SNAP_SPOKE : len >= R - 2*k && len <= R + (TICK + 6)*k ? SNAP_TICK : 0;
  const deg = dth*180/Math.PI; return step ? Math.round(deg/step)*step : deg;
}

const lift = (h, f) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, n >> 8 & 255, n & 255].map(x => Math.round(x + (255 - x)*f)); return `rgb(${c})`; };
const dim = (h, f) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, n >> 8 & 255, n & 255].map(x => Math.round(x*f)); return `rgb(${c})`; };
function path(ctx, pts, close) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); if (close) ctx.closePath(); }

function paintCone(ctx, a, col, on, sz = 9) {
  const v = [a.T2[0] - a.B2[0], a.T2[1] - a.B2[1]], l = Math.hypot(...v) || 1, n = [-v[1]/l*sz, v[0]/l*sz];
  const g = ctx.createLinearGradient(a.B2[0] - n[0], a.B2[1] - n[1], a.B2[0] + n[0], a.B2[1] + n[1]);
  g.addColorStop(0, lift(col, on ? .55 : .3)); g.addColorStop(1, dim(col, on ? .95 : .7));
  ctx.fillStyle = g; path(ctx, a.hull, true); ctx.fill();
  if (a.away) { ctx.fillStyle = dim(col, .55); path(ctx, a.base, true); ctx.fill(); }
  ctx.strokeStyle = '#0006'; ctx.lineWidth = 1; path(ctx, a.hull, true); ctx.stroke();
}
function paintGrab(ctx, r, col, on) {
  for (const q of r.cones) paintCone(ctx, q, col, on, 8);
  ctx.fillStyle = on ? lift(col, .35) : col; ctx.beginPath(); ctx.arc(...r.g2, on ? 7 : 6, 0, 2*Math.PI); ctx.fill();
  ctx.strokeStyle = '#0008'; ctx.lineWidth = 1; ctx.stroke();
}
// st = {hover: {j}, drag: {j, th0, dth, deg}}: the drag draws only its own handle
export function draw(ctx, G, L, st = {}) {
  const act = st.drag ?? st.hover, only = st.drag ? st.drag.j : null;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (L.mode === 'move') {
    if (only != null) { const a = L.arrows[only]; if (a) {   // the axis it slides along
      const v = [a.T2[0] - L.c2[0], a.T2[1] - L.c2[1]], l = Math.hypot(...v) || 1, e = Math.max(G.W, G.H)*2;
      ctx.setLineDash([6, 5]); ctx.strokeStyle = AXC[only]; ctx.lineWidth = 1;
      path(ctx, [[L.c2[0] - v[0]/l*e, L.c2[1] - v[1]/l*e], [L.c2[0] + v[0]/l*e, L.c2[1] + v[1]/l*e]]); ctx.stroke(); ctx.setLineDash([]); } }
    for (const a of L.arrows) { if (!a || (only != null && a.j !== only)) continue; const col = AXC[a.j], on = act?.j === a.j;
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; path(ctx, [L.c2, a.B2]); ctx.stroke();
      paintCone(ctx, a, col, on); }
    return; }
  for (const r of L.rings) { if (only != null && r.j !== only) continue; const col = AXC[r.j], on = act?.j === r.j;
    ctx.strokeStyle = on ? lift(col, .35) : col; ctx.lineWidth = on ? 2.5 : 1.5; path(ctx, r.pts); ctx.stroke(); }
  if (only != null) {   // the scale, the snap spokes and the pointer
    const {j, th0, dth} = st.drag, col = lift(AXC[j], .5), R = L.R, k = L.k, P = (rr, th) => G.P(ringPt(L.c, j, rr, th));
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    for (let i = 0; i < 72; i++) { const th = th0 + i*Math.PI/36; path(ctx, [P(R, th), P(R + (i % 2 ? TOOTH : TICK)*k, th)]); ctx.stroke(); }
    for (let i = 0; i < 8; i++) { const th = th0 + i*Math.PI/4; path(ctx, [P(R/3, th), P(2*R/3, th)]); ctx.stroke(); }
    const th = th0 + dth, g = P(R, th); ctx.strokeStyle = AXC[j]; ctx.lineWidth = 1.5; path(ctx, [L.c2, g]); ctx.stroke();
    paintGrab(ctx, grabber(G, L.c, j, R, th, k), AXC[j], true);
    return; }
  for (const r of L.rings) paintGrab(ctx, r, AXC[r.j], act?.j === r.j);
}
// a value beside the pointer while dragging
export function label(ctx, G, x, y, text) {   // kept inside the view
  ctx.font = '500 13px Inter, system-ui, sans-serif'; const w = ctx.measureText(text).width + 14;
  const bx = x + 16 + w > G.W - 4 ? x - 16 - w : x + 16, by = Math.min(y + 14, G.H - 28);
  ctx.fillStyle = '#211913e8'; ctx.strokeStyle = '#4a3a2d'; ctx.beginPath(); ctx.roundRect(bx, by, w, 24, 6); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#f1e7da'; ctx.textBaseline = 'middle'; ctx.fillText(text, bx + 7, by + 12.5);
}
