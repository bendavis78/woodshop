// Read an assembly file into named parts: 3MF (objects and components), STL (ASCII or binary) and OBJ.
// Every mesh is split into its separate bodies, so an assembly saved as one mesh still comes apart, as long as
// the bodies were not fused into one.
import {splitShells, volume} from './mesh.js';

export const FFLATE = 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js';

// reverse every triangle's winding, in place
function flip(f) { for (let t = 0; t < f.length; t += 3) { const a = f[t+1]; f[t+1] = f[t+2]; f[t+2] = a; } }

export async function readAssembly(name, buf) {
  const ext = name.toLowerCase().split('.').pop();
  let objs;   // [{name, v, f}] before splitting
  if (ext === '3mf') objs = await read3MF(buf);
  else if (ext === 'stl') objs = [{name: base(name), ...readSTL(buf)}];
  else if (ext === 'obj') objs = readOBJ(new TextDecoder().decode(buf), base(name));
  else throw new Error(`Woodshop can't read .${ext} files. Use 3MF, STL or OBJ.`);
  const parts = [];
  for (const [n, o] of objs.entries()) { const obj = o.item ?? n;   // obj: which of the file's objects a part came from (print layouts keep those together)
    if (!o.f.length) continue;
    const bodies = splitShells(o.v, o.f);
    for (const b of bodies) if (volume(b.v, b.f) < 0) flip(b.f);   // inside out (wound the wrong way): turn it right side out
    bodies.forEach((b, i) => parts.push({name: bodies.length < 2 ? o.name : objs.length === 1 ? `Part ${i+1}` : `${o.name} ${i+1}`, v: b.v, f: b.f, obj}));
  }
  if (!parts.length) throw new Error('No triangles found in that file.');
  const seen = new Map();   // keep names unique
  for (const p of parts) { const n = (seen.get(p.name) || 0) + 1; seen.set(p.name, n); if (n > 1) p.name += ` (${n})`; }
  return {name: base(name), parts};
}
const base = n => n.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

export function readSTL(buf) {
  const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : -1;
  if (n >= 0 && 84 + 50*n === buf.byteLength) {
    const v = new Float32Array(n*9), f = new Uint32Array(n*3);
    for (let t = 0; t < n; t++) { const o = 84 + 50*t + 12;
      for (let k = 0; k < 9; k++) v[9*t+k] = dv.getFloat32(o + 4*k, true);
      f[3*t] = 3*t; f[3*t+1] = 3*t+1; f[3*t+2] = 3*t+2; }
    return {v, f};
  }
  const txt = new TextDecoder().decode(buf), V = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m;
  while ((m = re.exec(txt))) V.push(+m[1], +m[2], +m[3]);
  const v = new Float32Array(V.length - V.length % 9), f = new Uint32Array(v.length/3).map((_, i) => i);
  v.set(V.slice(0, v.length)); return {v, f};
}

export function readOBJ(txt, name) {
  const V = [], objs = []; let cur = null;
  const start = nm => { cur = {name: nm, F: []}; objs.push(cur); };
  for (const line of txt.split('\n')) {
    const s = line.trim().split(/\s+/);
    if (s[0] === 'v') V.push(+s[1], +s[2], +s[3]);
    else if (s[0] === 'o' || s[0] === 'g') { if (!cur || cur.F.length) start(s.slice(1).join(' ') || name); else cur.name = s.slice(1).join(' ') || name; }
    else if (s[0] === 'f') {
      if (!cur) start(name);
      const ix = s.slice(1).map(x => { const i = parseInt(x, 10); return i < 0 ? V.length/3 + i : i - 1; });
      for (let k = 1; k + 1 < ix.length; k++) cur.F.push(ix[0], ix[k], ix[k+1]);
    }
  }
  const v = new Float32Array(V);
  return objs.filter(o => o.F.length).map(o => ({name: o.name, v, f: new Uint32Array(o.F)}));
}

// --- 3MF: a zip of XML. Objects hold a mesh or components (other objects, maybe in other model files);
// build items place objects. Each object with a mesh, as placed, is read; objects made of components give one
// entry per component.
async function read3MF(buf) {
  const {unzipSync} = await import(FFLATE);
  const files = unzipSync(new Uint8Array(buf)), dec = new TextDecoder();
  const models = {};
  for (const k in files) if (/\.model$/i.test(k)) models['/' + k.replace(/^\//, '')] = parseModel(dec.decode(files[k]));
  const rootPath = Object.keys(models).find(k => /^\/3D\/3dmodel\.model$/i.test(k)) || Object.keys(models)[0];
  if (!rootPath) throw new Error('This 3MF has no model file.');
  const out = [];
  let item = 0;   // the build item each mesh belongs to
  const place = (path, id, M, nameHint) => {
    const mdl = models[path], o = mdl?.objects[id]; if (!o) return;
    const nm = o.name || nameHint || `object ${id}`;
    if (o.mesh) { const v = new Float32Array(o.mesh.v.length);
      for (let i = 0; i < v.length; i += 3) { const x = o.mesh.v[i], y = o.mesh.v[i+1], z = o.mesh.v[i+2];
        for (let k = 0; k < 3; k++) v[i+k] = (x*M[k] + y*M[3+k] + z*M[6+k] + M[9+k])*mdl.unit; }
      out.push({name: nm, v, f: o.mesh.f, item}); }
    for (const c of o.comps) place(c.path ? '/' + c.path.replace(/^\//, '') : path, c.id, mul(c.M, M), o.comps.length > 1 ? null : nm);
  };
  const root = models[rootPath];
  for (const it of root.build) { place(it.path ? '/' + it.path.replace(/^\//, '') : rootPath, it.id, it.M); item++; }
  return out;
}
const ID = [1,0,0, 0,1,0, 0,0,1, 0,0,0];
const tf = s => { if (!s) return ID; const a = s.trim().split(/\s+/).map(Number); return a.length === 12 ? a : ID; };
function mul(A, B) {   // 3MF row-vector transforms: apply A, then B
  const R = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R.push(A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j]);
  for (let j = 0; j < 3; j++) R.push(A[9]*B[j] + A[10]*B[3+j] + A[11]*B[6+j] + B[9+j]);
  return R;
}
const UNITS = {micron: .001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000};
function parseModel(xml) {
  const attrs = s => { const a = {}; s.replace(/([\w:]+)\s*=\s*"([^"]*)"/g, (_, k, v) => a[k] = v); return a; };
  const objects = {}, build = []; let obj = null, V = null, F = null, unit = 1;
  const re = /<(\/?)([\w:]+)([^>]*?)(\/?)>/g; let m;
  while ((m = re.exec(xml))) {
    const [, close, tag0, rest] = m, tag = tag0.replace(/^\w+:/, '');
    if (close) { if (tag === 'object' && obj) { if (V) obj.mesh = {v: new Float32Array(V), f: new Uint32Array(F)}; obj = V = F = null; } continue; }
    if (tag === 'model') { unit = UNITS[attrs(rest).unit] || 1; continue; }
    if (tag === 'object') { const a = attrs(rest); obj = {name: a.name, comps: []}; objects[a.id] = obj; continue; }
    if (tag === 'mesh') { V = []; F = []; continue; }
    if (tag === 'vertex' && V) { const a = attrs(rest); V.push(+a.x, +a.y, +a.z); continue; }
    if (tag === 'triangle' && F) { const a = attrs(rest); F.push(+a.v1, +a.v2, +a.v3); continue; }
    if (tag === 'component' && obj) { const a = attrs(rest); obj.comps.push({id: a.objectid, M: tf(a.transform), path: a['p:path'] || a.path}); continue; }
    if (tag === 'item') { const a = attrs(rest); build.push({id: a.objectid, M: tf(a.transform), path: a['p:path'] || a.path}); }
  }
  return {objects, build, unit};
}
