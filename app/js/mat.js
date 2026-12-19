// Small matrix helpers. 4x4 matrices are row-major flat arrays of 16; 3x3 are flat arrays of 9.
export const rad = d => d*Math.PI/180;
export const rx = a => { a = rad(a); const c = Math.cos(a), s = Math.sin(a); return [1,0,0, 0,c,-s, 0,s,c]; };
export const ry = a => { a = rad(a); const c = Math.cos(a), s = Math.sin(a); return [c,0,s, 0,1,0, -s,0,c]; };
export const rz = a => { a = rad(a); const c = Math.cos(a), s = Math.sin(a); return [c,-s,0, s,c,0, 0,0,1]; };
export const m3 = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C.push(A[i*3]*B[j] + A[i*3+1]*B[3+j] + A[i*3+2]*B[6+j]); return C; };
export const m4 = (A, B) => { const C = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += A[i*4+k]*B[k*4+j]; C.push(s); } return C; };
export const I4 = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
export const T4 = o => [1,0,0,o[0], 0,1,0,o[1], 0,0,1,o[2], 0,0,0,1];
export function inv4(M) {   // inverse of an affine matrix (any invertible 3x3 part)
  const R = [M[0],M[1],M[2],M[4],M[5],M[6],M[8],M[9],M[10]], t = [M[3],M[7],M[11]];
  const d = R[0]*(R[4]*R[8]-R[5]*R[7]) - R[1]*(R[3]*R[8]-R[5]*R[6]) + R[2]*(R[3]*R[7]-R[4]*R[6]);
  const I = [(R[4]*R[8]-R[5]*R[7])/d, (R[2]*R[7]-R[1]*R[8])/d, (R[1]*R[5]-R[2]*R[4])/d, (R[5]*R[6]-R[3]*R[8])/d, (R[0]*R[8]-R[2]*R[6])/d,
    (R[2]*R[3]-R[0]*R[5])/d, (R[3]*R[7]-R[4]*R[6])/d, (R[1]*R[6]-R[0]*R[7])/d, (R[0]*R[4]-R[1]*R[3])/d];
  const ti = [-(I[0]*t[0]+I[1]*t[1]+I[2]*t[2]), -(I[3]*t[0]+I[4]*t[1]+I[5]*t[2]), -(I[6]*t[0]+I[7]*t[1]+I[8]*t[2])];
  return [I[0],I[1],I[2],ti[0], I[3],I[4],I[5],ti[1], I[6],I[7],I[8],ti[2], 0,0,0,1];
}
export const xf = (M, p) => [0,1,2].map(i => M[4*i]*p[0] + M[4*i+1]*p[1] + M[4*i+2]*p[2] + M[4*i+3]);
export const xd = (M, d) => [0,1,2].map(i => M[4*i]*d[0] + M[4*i+1]*d[1] + M[4*i+2]*d[2]);   // direction (no translation)
export const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
export const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
export const add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
export const scl = (a, s) => [a[0]*s, a[1]*s, a[2]*s];
export const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };

// The slab frame: u along the grain, v across, n out of the slab's face (mm). The log (in log units) is turned by
// yaw / pitch / roll, scaled by g.scale (mm per log unit), and placed so its pith passes n = -r (r mm under the
// face), v = vp, with the log's middle at u = s. Returns the matrix slab <- log. Same maths as go-board's
// kumiko_wood.py boardLB().
const R0 = [0,0,1, 1,0,0, 0,1,0], PITH0 = [3, 5];
export function boardLB(r, vp, s, g) {
  const k = g.scale, RL = m3(rz(g.yaw), m3(ry(-g.pitch), m3(rx(g.roll), R0))), pv = [PITH0[0]*k, PITH0[1]*k, 0];
  const t = [s - (RL[0]*pv[0]+RL[1]*pv[1]), vp - (RL[3]*pv[0]+RL[4]*pv[1]), -r - (RL[6]*pv[0]+RL[7]*pv[1])];
  return [RL[0]*k,RL[1]*k,RL[2]*k,t[0], RL[3]*k,RL[4]*k,RL[5]*k,t[1], RL[6]*k,RL[7]*k,RL[8]*k,t[2], 0,0,0,1];
}
