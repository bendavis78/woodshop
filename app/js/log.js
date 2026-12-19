// The procedural log. One 2D ring shape (eccentric pith + lobes, a sum of harmonics) carried along a gently bending
// pith; band widths are random (gamma) with slow good/bad-year runs. A point's band = how many ring boundaries lie
// inside rho = r/(1 + shape); odd = earlywood. Units are log units, pith at local (3, 5) plus the bend.
//
// The preview shader (FIELD_GLSL) and the CPU field (rhoAt) must stay identical: the layout optimizer measures parts
// with rhoAt and the export will build modifiers from it. research/proclog.py is the numpy twin (seeds differ).
export const LOGR = 200, LOGH = 267.5;
export const PDEF = {seed: 7, width: 2.1, wvar: .45, runs: .35, early: .5, ecc: .07, lobes: .012, bend: 12, blen: 520, kink: .15};
export const PROC = [['seed','Seed',1,999,1,''],['width','Ring width',1,5,.05,'u'],['wvar','Width scatter',0,1,.01,''],['runs','Year runs',0,1,.01,''],
  ['early','Earlywood share',.2,.8,.01,''],['ecc','Off-centre pith',0,.25,.005,''],['lobes','Lobes',0,.05,.001,''],
  ['bend','Pith bend',0,40,.5,'u'],['blen','Bend length',150,1200,10,'u'],['kink','Kinks',0,1,.01,'']];

export function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0)/4294967296; }; }

// Each part of the log draws from its own random stream (all from the seed), so changing one setting never
// reshuffles the others: ring width and scatter change only the rings, not the outline or the pith's bend.
export function genLog(p) {
  const stream = salt => { const rnd = mulberry(p.seed*7919 + salt);
    return {rnd, uni: (a, b) => a + (b-a)*rnd(), nrm: () => Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd())}; };
  const {rnd, nrm} = stream(13);
  const gam = k => { if (k < 1) return gam(k+1)*Math.pow(rnd(), 1/k);   // Marsaglia-Tsang
    const d = k-1/3, c = 1/Math.sqrt(9*d); for (;;) { let x, v; do { x = nrm(); v = 1+c*x; } while (v <= 0); v = v*v*v; const u = rnd();
      if (Math.log(u) < .5*x*x + d - d*v + d*Math.log(v)) return d*v; } };
  const n = Math.min(1000, Math.ceil(LOGR/p.width*1.6) + 8), k = 1/Math.max(p.wvar, .03)**2;
  const w = Array.from({length: n}, () => gam(k)/k*p.width);
  const yr = stream(101), z = Array.from({length: n+24}, yr.nrm), hw = Array.from({length: 25}, (_, i) => .5-.5*Math.cos(2*Math.PI*i/24));
  const t = w.map((_, i) => hw.reduce((s, h, j) => s + h*z[i+j], 0)), sd = Math.sqrt(t.reduce((s, x) => s + x*x, 0)/n) || 1;
  const B = new Float32Array(n+1); let acc = 0;
  for (let i = 0; i < n; i++) { acc += w[i]*Math.exp(p.runs*t[i]/sd)*(i % 2 ? 2*p.early : 2*(1-p.early)); B[i+1] = acc; }
  const sh = stream(211), H = []; for (let m = 1; m <= 12; m++) { const a = m === 1 ? p.ecc : p.lobes*sh.uni(.3, 1.3)*Math.sqrt(3/Math.max(m, 3)); H.push(m, a, sh.uni(0, 2*Math.PI)); }
  const pb = stream(307), P = []; for (let i = 0; i < 4; i++) P.push(pb.uni(.6, 1)*p.bend, p.blen*pb.uni(.8, 1.2), pb.uni(0, 2*Math.PI));
  return {B, H: new Float32Array(H), P: new Float32Array(P), kink: p.kink};
}

const TAU = 2*Math.PI;
export function pithAt(L, z) {   // the pith's (x, y) at height z, log units
  const P = L.P;
  return [3 + P[0]*Math.sin(TAU*z/P[1] + P[2]) + L.kink*P[3]*Math.sin(TAU*z/(.37*P[4]) + P[5]),
          5 + P[6]*Math.sin(TAU*z/P[7] + P[8]) + L.kink*P[9]*Math.sin(TAU*z/(.41*P[10]) + P[11])];
}
export function shapeAt(L, th) { const H = L.H; let s = 0; for (let h = 0; h < 12; h++) s += H[3*h+1]*Math.cos(H[3*h]*th + H[3*h+2]); return s; }
export function rhoAt(L, x, y, z) {   // ring radius of a point (log units): rho = LOGR is the bark
  const c = pithAt(L, z), qx = x - c[0], qy = y - c[1], r = Math.hypot(qx, qy);
  return r/(1 + shapeAt(L, Math.atan2(qy, qx))*Math.min(Math.max(r/30, 0), 1));
}
export function bandOf(L, rho) {   // largest i with B[i] <= rho (odd = earlywood)
  const B = L.B; let lo = 0, hi = B.length-1;
  while (lo < hi) { const md = (lo+hi+1) >> 1; if (B[md] <= rho) lo = md; else hi = md-1; }
  return lo;
}
export const meanBand = L => L.B[L.B.length-1]/(L.B.length-1);   // mean band width, log units

// GLSL twin of rhoAt + bandOf, with one-pixel antialiasing of band edges. p = point in log units.
export const FIELD_GLSL = `
uniform highp sampler2D uB; uniform int uN; uniform vec3 uH[12]; uniform vec3 uP[4]; uniform float uKink, uR, uHalf;
float bnd(int i) { return texelFetch(uB, ivec2(i, 0), 0).r; }
float rhoOf(vec3 p) {
  const float TAU = 6.2831853;
  vec2 c = vec2(3., 5.) + vec2(uP[0].x*sin(TAU*p.z/uP[0].y + uP[0].z) + uKink*uP[1].x*sin(TAU*p.z/(.37*uP[1].y) + uP[1].z),
                               uP[2].x*sin(TAU*p.z/uP[2].y + uP[2].z) + uKink*uP[3].x*sin(TAU*p.z/(.41*uP[3].y) + uP[3].z));
  vec2 q = p.xy - c; float r = length(q), th = atan(q.y, q.x), sh = 0.;
  for (int i = 0; i < 12; i++) sh += uH[i].y*cos(uH[i].x*th + uH[i].z);
  return r/(1. + sh*clamp(r/30., 0., 1.));
}
// returns (band index, distance to the nearer band edge in rho units)
vec2 bandOf(float rho) {
  int lo = 0, hi = uN-1;
  for (int it = 0; it < 12; it++) { if (lo >= hi) break; int md = (lo+hi+1)/2; if (bnd(md) <= rho) lo = md; else hi = md-1; }
  return vec2(float(lo), min(rho - bnd(lo), bnd(min(lo+1, uN-1)) - rho));
}`;

// the bark: the surface rho = LOGR around the bending pith, capped at both ends
export function barkMesh(L, NT = 256, DZ = 5) {
  const zs = []; for (let z = -LOGH; z < LOGH + 1e-6; z += DZ) zs.push(Math.min(z, LOGH));
  const nr = zs.length, v = new Float32Array((nr*NT + 2)*3), idx = [];
  zs.forEach((z, i) => {
    const [cx, cy] = pithAt(L, z);
    if (i === 0) v.set([cx, cy, z], nr*NT*3); if (i === nr-1) v.set([cx, cy, z], (nr*NT+1)*3);
    for (let j = 0; j < NT; j++) { const th = -Math.PI + TAU*j/NT, r = LOGR*(1 + shapeAt(L, th));
      v.set([cx + r*Math.cos(th), cy + r*Math.sin(th), z], (i*NT + j)*3); } });
  for (let i = 0; i < nr-1; i++) for (let j = 0; j < NT; j++) { const a = i*NT+j, b = i*NT+(j+1)%NT, c = (i+1)*NT+(j+1)%NT, d = (i+1)*NT+j; idx.push(a, b, c, a, c, d); }
  for (let j = 0; j < NT; j++) idx.push(nr*NT, (j+1)%NT, j, nr*NT+1, (nr-1)*NT+j, (nr-1)*NT+(j+1)%NT);
  return {v, i: new Uint32Array(idx)};
}
