// Woodshop UI: load an assembly, pack its parts into the log, let the user move and turn them, preview.
import {m4, inv4, xf, T4, I4} from './mat.js';
import {genLog, PDEF, PROC, LOGR, LOGH} from './log.js';
import {SCALE, placement, viewFromLog, obb, obbBounds, check, axisRot, mul3, app3} from './layout.js';
import * as GZ from './gizmo.js';
import {makeCube, tween} from './viewcube.js';
import {makeRenderer, viewMat, invFull} from './render.js';
import {rayTri, rayBox, bounds} from './mesh.js';
import {sampleParts} from './sample.js';
import {EXPORT_DEF, FINISHES, FACES, SLICERS, fuzzOn} from './export.js';

const $ = id => document.getElementById(id);
// turn a control off or on; while off, its tooltip says how to turn it on (data-off), and its own title comes back after
function dis(el, off) {
  if ('disabled' in el) el.disabled = off;
  if (el.dataset.off) { el.dataset.tip ??= el.title; el.title = off ? el.dataset.off : el.dataset.tip; }
}
const esc = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = v => String(+(+v).toFixed(2));
const LS = {get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
            set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }};

// ---------- state ----------
// ASM: the loaded assembly (geometry, not in history). S: everything the user changes; S.place, S.k and S.proc
// are in the history. S.place[i] = {Q, t}: part i in the log's frame (layout.js); S.k = mm per log unit.
// S.keep[i] = part i's original triangles kept clear of fuzz (faces the user excluded); S.exp[i] = part i's export
// settings {finish, fuzz, pdist}. Both are in the history. S.print = the print layout, or null (each part prints as
// it lies in the log): {name, prints: per part {M: assembly -> print, obj} or null}; in the history too.
let ASM = null, LOG = null, logVer = 0, stamp = null, marking = false, isolate = false;
let S = {place: [], keep: {}, exp: [], print: null, k: SCALE, how: 'stacked', proc: {...PDEF}, sel: [0], explode: false, cam: {a: -1.1, e: .38, d: 300}, lcam: {a: -2.2, e: .5, d: 430}, boards: true, bark: true, cut: null};
const stampOf = () => JSON.stringify([S.k, S.proc, S.how]);   // what the last packing was made for

// ---------- worker (falls back to this thread) ----------
let W, seq = 0, inline = null; const pend = new Map();
async function work(op, args, onp) {
  if (W === undefined) try {
    W = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
    W.onmessage = e => { const p = pend.get(e.data.id); if (!p) return; if (e.data.progress) return p.onp?.(...e.data.progress); pend.delete(e.data.id); e.data.error ? p.rej(new Error(e.data.error)) : p.res(e.data.result); };
    W.onerror = () => { W = null; for (const [, p] of pend) p.retry(); pend.clear(); };
  } catch { W = null; }
  if (W) return new Promise((res, rej) => { const id = ++seq; pend.set(id, {res, rej, onp, retry: () => work(op, args, onp).then(res, rej)}); W.postMessage({id, op, args}); });
  inline ||= await import('./tasks.js').then(t => ({t, parts: []}));
  if (op === 'import') { const a = await inline.t.importFile(args.name, args.buf); inline.parts = a.parts; return a; }
  if (op === 'setParts') { inline.parts = args.parts.map(p => ({...p})); inline.t.analyse(inline.parts); return inline.parts.map(p => ({box: p.box, axes: p.axes})); }
  if (op === 'pack') return inline.t.packTask(inline.parts, args.k, args.proc, args.how);
  if (op === 'contacts') return inline.t.contactsTask(inline.parts);
  if (op === 'fuzz') return inline.t.fuzzTask(inline.parts, args);
  if (op === 'print') return inline.t.printTask(inline.parts, args);
  if (op === 'export') return inline.t.exportTask(inline.parts, args, onp);
}

// ---------- status ----------
function status(t, err) { const s = $('status'); s.hidden = !t; s.textContent = t || ''; s.classList.toggle('err', !!err); }

// ---------- loading ----------
async function setAssembly(a) {   // a = {name, parts, sample?}
  curName = '';
  ASM = a; a.parts.forEach(p => { p.box ||= bounds(p.v); });
  // saved layouts hold part placements against the parts' world positions, so the key includes where every part is
  ASM.key = `${a.name}:${a.parts.length}:` + a.parts.map(p => `${p.f.length}@${[...p.box.min, ...p.box.max].map(x => x.toFixed(1)).join(',')}`).join(';');
  const B = a.parts.map(p => p.box), mn = [0,1,2].map(k => Math.min(...B.map(b => b.min[k]))), mx = [0,1,2].map(k => Math.max(...B.map(b => b.max[k])));
  ASM.centre = mn.map((x, k) => (x + mx[k])/2); ASM.size = Math.max(...mx.map((x, k) => x - mn[k]), 10);
  for (const R of [asmR, logR]) R.setParts(a.parts);
  ASM.contacts = null; ASM.adj = []; fuzzKey = ''; a.parts.forEach((_, i) => { for (const o of 'jkz') asmR.setOverlay(o+i, null); });
  for (const l of LISTS) l.innerHTML = '';
  $('asmname').textContent = a.sample ? 'sample: kumiko box' : a.name;
  S.sel = [0]; S.keep = {}; S.print = null; S.exp = a.parts.map(() => ({...EXPORT_DEF})); S.cam = {a: -1.1, e: .38, d: ASM.size*2.1}; S.tgt = [...ASM.centre]; S.cut = null; S.ltgt = null;
  const last = LS.get(LASTK, null);
  if (last?.asm === ASM.key && last.state?.place?.length === a.parts.length) restore(last.state); else await repack();
  H = {list: [], idx: -1}; keepUI(); printUI(); commit(); fitLog(); update(); status('');
}
async function repack() {
  status('Packing…');
  const r = await work('pack', {k: S.k, proc: S.proc, how: S.how});
  S.place = r.place; stamp = stampOf(); chkDirty = true; dirty = true;
  status('');
}
async function loadSample() {
  status('Loading the sample…');
  const meta = await (await fetch('meta.json')).json(), txt = await (await fetch('parts.b64.txt')).text();
  const bin = atob(txt.trim()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const parts = sampleParts(meta, u8.buffer);
  const r = await work('setParts', {parts: parts.map(p => ({name: p.name, v: p.v, f: p.f}))});
  parts.forEach((p, i) => Object.assign(p, r[i]));
  await setAssembly({name: 'kumiko box', parts, sample: true});
}
// the last imported file, kept in this browser (IndexedDB: meshes are too big for localStorage) so a reload opens it
// again; its layout comes back from LASTK, which is keyed by the assembly
const FILEDB = {
  db: () => new Promise((ok, no) => { const r = indexedDB.open('woodshop', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }),
  async run(mode, f) { const db = await this.db(); return new Promise((ok, no) => { const t = db.transaction('files', mode), r = f(t.objectStore('files'));
    t.oncomplete = () => { db.close(); ok(r?.result); }; t.onerror = t.onabort = () => { db.close(); no(t.error); }; }); },
  get: () => FILEDB.run('readonly', s => s.get('last')),
  put: x => FILEDB.run('readwrite', s => s.put(x, 'last')),
  clear: () => FILEDB.run('readwrite', s => s.delete('last')),
};
async function openFile(file) {
  if (!file) return;
  status(`Reading ${file.name}…`);
  try {
    const buf = await file.arrayBuffer();
    await openBuf(file.name, buf);
    FILEDB.put({name: file.name, buf}).catch(err => console.warn('Could not keep the file for the next visit:', err));
  } catch (err) { status('Could not open that file: ' + (err.message || err), true); console.error(err); }
}
async function openBuf(name, buf) {
  const a = await work('import', {name, buf});
  if (a.parts.length > 400) throw new Error(`${a.parts.length} parts: the limit is 400.`);
  await setAssembly({name: a.name, parts: a.parts});
}
// on start: the last imported file, else the sample
async function openLast() {
  const last = await FILEDB.get().catch(() => null);
  if (last?.buf) {
    status(`Reading ${last.name}…`);
    try { return await openBuf(last.name, last.buf); }
    catch (err) { console.error(err); FILEDB.clear().catch(() => {}); }   // it no longer opens: forget it
  }
  await loadSample();
}

// ---------- placement ----------
const placeOf = i => S.place[i] && placement(ASM.parts[i], S.place[i], S.k);
const isSel = i => S.sel.includes(i);
function explodeT(i) {
  if (!S.explode) return I4; const b = ASM.parts[i].box, c = ASM.centre;
  return T4([0,1,2].map(k => ((b.min[k] + b.max[k])/2 - c[k])*.45));
}

// ---------- drawing ----------
let asmR, logR, dirty = true, colors = {early: [0,0,0], late: [0,0,0]};
// parts have no colours of their own: selected parts are tinted in both views; in the log view the others get a
// tint too, so every part stands out from the log's wood (neither hue is near the wood's orange-brown)
// how strongly the selection colours show over the wood (the colours are the user's: COL.s, COL.u)
const A_SEL = .4, L_SEL = .6, L_UNSEL = .55;
const TINT = (h, a) => [parseInt(h.slice(1,3),16)/255, parseInt(h.slice(3,5),16)/255, parseInt(h.slice(5,7),16)/255, a];
function asmItems() {
  const items = [];
  ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P || (isolate && S.sel.length && !isSel(i))) return; const T = explodeT(i);
    const ex = UI.tab === 'export', L = inv4(m4(T, P));
    // no top finish: only the fuzzy faces show the figure (shown on the export tab); no fuzz either: none of it does
    const plain = S.exp[i]?.finish === 'none' && (ex || !fuzzOn(S.exp[i])), tint = isSel(i) ? TINT(COL.s, A_SEL) : null;
    items.push({i, M: T, log: L, plain, tint, draw: () => asmR.drawPart(i)});
    if (ex && plain && asmR.hasOverlay('z'+i)) items.push({M: T, log: L, tint, over: true, draw: () => asmR.drawOverlay('z'+i)});
    // export tab: patterns, not colours (the parts have colours): joints stripes, excluded cross-hatch, fuzzy dots
    if (ex) for (const [key, pat] of [['j', 1], ['k', 2], ['z', 3]]) if (asmR.hasOverlay(key+i))
      items.push({M: T, log: L, tint: TINT('#140e0a', .88), pat, over: true, draw: () => asmR.drawOverlay(key+i)}); });
  return items;
}
function drawAsm() {
  const v = viewMat(asmR.canvas, S.cam, S.tgt, ASM.size*20);
  asmR.lastView = v;
  asmR.render({...v, items: asmItems(), log: LOG, logVer, colors, cull: true, outline: true});
}
function logItems() {
  const LB = viewFromLog(S.k), items = [];
  if (S.boards) ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P) return;
    items.push({i, M: m4(LB, inv4(P)), log: inv4(LB), plain: S.exp[i]?.finish === 'none' && !fuzzOn(S.exp[i]), tint: isSel(i) ? TINT(COL.s, L_SEL) : TINT(COL.u, L_UNSEL), draw: () => logR.drawPart(i)}); });
  return {LB, items};
}
function drawLog() {
  const {LB, items} = logItems();
  const v = viewMat(logR.canvas, S.lcam, S.ltgt || blockCentre(), 6000, true); logR.lastView = v;
  const rg = cutRange(), c = S.cut, q = [];
  const quad = (A, B, C, D) => q.push(...A, ...B, ...C, ...A, ...C, ...D);
  const [u0] = rg.u, [v0] = rg.v, [n0, n1] = rg.n, u1 = rg.u[1], v1 = rg.v[1];
  if (c) { // cutaway: the log is kept where u >= end cut, v >= edge cut and n <= face cut; each cut draws its face of that block
    const cu = c.on.u ? c.u : u0, cv = c.on.v ? c.v : v0, cn = c.on.n ? c.n : n1;
    if (c.on.u) quad([cu,cv,n0],[cu,v1,n0],[cu,v1,cn],[cu,cv,cn]);
    if (c.on.v) quad([cu,cv,n0],[u1,cv,n0],[u1,cv,cn],[cu,cv,cn]);
    if (c.on.n) quad([cu,cv,cn],[u1,cv,cn],[u1,v1,cn],[cu,v1,cn]);
  }
  if (q.length) { const gl = logR.gl; gl.bindBuffer(gl.ARRAY_BUFFER, logR.quads.vb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(q));
    items.push({M: I4, log: inv4(LB), cut: true, draw: () => { gl.bindVertexArray(logR.quads.vao); gl.drawArrays(gl.TRIANGLES, 0, q.length/3); }}); }
  logR.render({...v, items, log: LOG, logVer, colors, cull: false, outline: true, shell: S.bark ? LB : null});
}
function frame() {
  if (dirty && ASM && S.place.length) { dirty = false;
    if (asmR.canvas.clientWidth) { drawAsm(); acube.draw(); } if (logR.canvas.clientWidth) { drawLog(); lcube.draw(); drawGizmo(); }
    if (chkDirty && performance.now() - chkAt > 120) panelsUI(); }
  requestAnimationFrame(frame);
}

// ---------- the log view's cut planes ----------
function cutRange() { const k = S.k, L = LOGH*k*1.05, H = LOGR*k*1.15; return {u: [-L, L], v: [-H, H], n: [-H, H]}; }
function partsBox() {   // the parts' extent in the log view frame
  const {LB} = logItems(), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  ASM.parts.forEach((p, i) => { const P = placeOf(i); if (!P) return; const M = m4(LB, inv4(P)), b = p.box;
    for (let c = 0; c < 8; c++) { const x = xf(M, [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]]);
      for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], x[k]); mx[k] = Math.max(mx[k], x[k]); } } });
  return {mn, mx};
}
function blockCentre() { const {mn, mx} = partsBox(); return mn.map((x, k) => (x + mx[k])/2); }
function cutDefaults() { const {mn, mx} = partsBox(), r = x => Math.round(x*2)/2;
  return {u: r(mn[0] - 4), v: r((mn[1] + mx[1])/2), n: r(mn[2] - 1.5), on: {u: true, v: true, n: true}}; }
function fitLog() {
  const {mn, mx} = partsBox(); S.cut = cutDefaults(); S.ltgt = blockCentre();
  S.lcam = {a: -2.2, e: .5, d: Math.max(120, Math.hypot(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2])*2.6)};
}
// ---------- panels ----------
// depth counts down from the log's centre, so it is the up axis with its sign turned
const MOVE = [['0','Along'],['1','Across'],['2','Depth']], SGN = [1, 1, -1];
const SIZE = ['dia','Log diameter',80,600,1,'mm'];
const CUTS = [['u','End cut'],['v','Edge cut'],['n','Face cut']];
const unit = u => u === '×' ? '×' : u ? ' ' + u : '';
const slider = ([k,l,a,b,s,u], v, pre) => `<div class="row"><label for="${pre}${k}">${l}</label><input type="range" id="${pre}${k}" min="${a}" max="${b}" step="${s}" value="${v}"><output id="${pre}${k}o" tabindex="0" title="Click to type a value">${v}${unit(u)}</output></div>`;
const xyz = (pre, u, step) => MOVE.map(([k, l]) => `<label><b><i style="background:${GZ.AXC[k]}"></i>${l}</b><span data-u="${u}"><input type="number" id="${pre}${k}" step="${step}" inputmode="decimal"${pre === 'r_' ? ' placeholder="0"' : ''}></span></label>`).join('');
$('pmove').innerHTML = xyz('m_', 'mm', .5); $('pturn').innerHTML = xyz('r_', '°', 15);
$('logsize').innerHTML = slider(SIZE, 2*LOGR*SCALE, 'g_');
$('procctl').innerHTML = PROC.map(g => slider(g, PDEF[g[0]], 'p_')).join('')
  + '<div class="split"><button class="btn" id="p_dice">New seed</button><button class="btn" id="p_reset">Reset log</button></div>';
// the drawer: the three cuts stacked, and beside them what to show
$('cuts').innerHTML = '<div class="cutrows">' + CUTS.map(([k,l]) => `<div class="row"><label for="c_${k}on"><input type="checkbox" id="c_${k}on" checked>${l}</label><input type="range" id="c_${k}" step=".5" aria-label="${l} position" data-off="Tick ${l} to move it"><output id="c_${k}o" tabindex="0" title="Click to type a value" data-off="Tick ${l} to set it"></output></div>`).join('')
  + `</div><div class="cutshow"><label class="row" for="c_boards"><span><input type="checkbox" id="c_boards" checked>Parts</span></label><label class="row" for="c_bark"><span><input type="checkbox" id="c_bark" checked>Log</span></label></div>`;
// what is wrong with the placement (cached until something changes)
let CH = [], chkDirty = true, chkAt = 0;
function checks() { if (chkDirty) { CH = check(ASM.parts, S.place, S.k, LOG); chkDirty = false; chkAt = performance.now(); } return CH; }
const bad = c => c && (c.over > .05 || c.hits.length);
// the selection's box in the log frame
function selBox() { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const i of S.sel) { const b = obbBounds(obb(ASM.parts[i], S.place[i])); for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], b.lo[j]); hi[j] = Math.max(hi[j], b.hi[j]); } }
  return {lo, hi, c: lo.map((x, j) => (x + hi[j])/2)}; }
function partsUI() {
  const C = checks(), all = S.sel.length === ASM.parts.length;
  if ($('plist').childElementCount !== ASM.parts.length) listParts();
  for (const l of LISTS) [...l.children].forEach((li, i) => { const on = isSel(i);
    li.classList.toggle('on', on); li.querySelector('input').checked = on; li.querySelector('.bad').hidden = !bad(C[i]); });
  for (const b of document.querySelectorAll('.selall')) dis(b, all);
  const none = !S.sel.length; for (const el of document.querySelectorAll('.psel')) { el.classList.toggle('off', none); dis(el, none); }
  const sb = none ? null : selBox();
  for (const [j] of MOVE) { const el = $('m_'+j); if (document.activeElement !== el) el.value = none ? '' : fmt((SGN[j]*sb.c[j]).toFixed(2)); }
  if (none) gmode = null;   // selecting nothing puts the move / rotate tool away
  $('gmode').hidden = none || !S.boards; gizmoUI();
  $('repack').classList.toggle('acc', stampOf() !== stamp);
}
// the part list, in the Parts and Export tabs: one selection
const LISTS = [...document.querySelectorAll('.plist')];
function listParts() {
  for (const l of LISTS) l.innerHTML = ASM.parts.map((q, i) => `<li><input type="checkbox" data-p="${i}" aria-label="Select ${esc(q.name)} too"><button data-only="${i}"><b>${esc(q.name)}</b><span class="bad warn" hidden title="Outside the log or overlapping another part">⚠</span></button></li>`).join('');
}
function panelsUI() { if (ASM && S.place.length) { partsUI(); exportUI(); } }

function update() {
  if (!ASM || !S.place.length) return;
  for (const b of $('how').children) b.setAttribute('aria-pressed', b.dataset.how === S.how); $('g_dia').value = 2*LOGR*S.k; $('g_diao').textContent = fmt((2*LOGR*S.k).toFixed(0)) + ' mm';
  for (const [k,,,,,u] of PROC) { $('p_'+k).value = S.proc[k]; $('p_'+k+'o').textContent = fmt(S.proc[k]) + (u ? ' ' + u : ''); }
  $('explode').checked = S.explode;
  if (S.cut) { const rg = cutRange();
    for (const [k] of CUTS) { const el = $('c_'+k); el.min = rg[k][0]; el.max = rg[k][1]; el.value = S.cut[k]; dis(el, !S.cut.on[k]); dis($('c_'+k+'o'), !S.cut.on[k]);
      $('c_'+k+'on').checked = S.cut.on[k]; $('c_'+k+'o').textContent = fmt(S.cut[k]) + ' mm'; } }
  $('c_boards').checked = S.boards; $('c_bark').checked = S.bark;
  chkDirty = true; dirty = true; panelsUI(); refreshFuzz();
}
// ---------- events ----------
$('g_dia').addEventListener('input', e => { S.k = +e.target.value/(2*LOGR); $('g_diao').textContent = fmt(e.target.value) + ' mm'; chkDirty = true; dirty = true; });
$('g_dia').addEventListener('change', () => { update(); commit(); });
// move: the fields hold the selection's centre; changing one shifts every selected part
const moveSel = (j, d) => { for (const i of S.sel) S.place[i].t[j] += d; chkDirty = true; dirty = true; };
for (const [j] of MOVE) {
  $('m_'+j).addEventListener('input', e => { const v = parseFloat(e.target.value); if (!ASM || !S.sel.length || !isFinite(v)) return; moveSel(j, SGN[j]*v - selBox().c[j]); });
  $('m_'+j).addEventListener('change', () => { if (ASM) { update(); commit(); } }); }
// rotate by: about the selection's centre; the field empties once it is done
function turnSel(R, c, from) { S.sel.forEach((i, n) => { const pl = S.place[i], o = from ? from[n] : pl;
  pl.Q = mul3(R, o.Q); pl.t = app3(R, o.t.map((x, j) => x - c[j])).map((x, j) => x + c[j]); }); chkDirty = true; dirty = true; }
for (const [j] of MOVE) $('r_'+j).addEventListener('change', e => { const v = parseFloat(e.target.value); e.target.value = '';
  if (!ASM || !S.sel.length || !isFinite(v) || !v) return; turnSel(axisRot(j, v), selBox().c); update(); commit(); });
for (const [k] of CUTS) {
  $('c_'+k).addEventListener('input', e => { if (S.cut) { S.cut[k] = +e.target.value; $('c_'+k+'o').textContent = fmt(S.cut[k]) + ' mm'; dirty = true; } });
  $('c_'+k+'on').addEventListener('change', e => { if (S.cut) { S.cut.on[k] = e.target.checked; update(); } }); }
// the view options: a drawer at the foot of the log view
function showOpts(on) { $('ldrawer').classList.toggle('open', on); $('lopt').setAttribute('aria-expanded', on); UI.drawer = on; LS.set(UIK, UI); }
$('lopt').addEventListener('click', () => showOpts(!UI.drawer));
$('lopts').addEventListener('keydown', e => { if (e.key === 'Escape') { showOpts(false); $('lopt').focus(); } });
$('c_boards').addEventListener('change', e => { S.boards = e.target.checked; dirty = true; panelsUI(); });
$('c_bark').addEventListener('change', e => { S.bark = e.target.checked; dirty = true; });
for (const [k] of PROC) $('p_'+k).addEventListener('input', e => { S.proc[k] = +e.target.value; regen(); });
$('p_dice').addEventListener('click', () => { S.proc.seed = 1 + Math.floor(Math.random()*999); regen(); });
$('p_reset').addEventListener('click', () => { S.proc = {...PDEF}; regen(); });
function regen() { LOG = genLog(S.proc); logVer++; for (const [k,,,,,u] of PROC) $('p_'+k+'o').textContent = fmt(S.proc[k]) + (u ? ' ' + u : ''); chkDirty = true; dirty = true; panelsUI(); }
// packing: picking a strategy only picks it; "Pack all parts" lays every part out again (lit when the strategy,
// the log or its size changed since the last packing)
const packCtl = on => { dis($('repack'), !on); for (const b of $('how').children) dis(b, !on); };
async function packNow() { packCtl(false); try { await repack(); fitLog(); commit(); update(); } finally { packCtl(true); } }
$('repack').addEventListener('click', packNow);
$('how').addEventListener('click', e => { const b = e.target.closest('[data-how]'); if (!b || !ASM) return; S.how = b.dataset.how; update(); commit(); });
// select: a click picks one part; Shift, Ctrl or Cmd adds it to the selection or takes it out; a click on nothing
// selects nothing (then the part controls are off)
function select(i, add) {
  if (!ASM) return;
  if (i == null || !ASM.parts[i]) { if (add || !S.sel.length) return; S.sel = []; }
  else if (add) S.sel = isSel(i) ? S.sel.filter(j => j !== i) : [...S.sel, i]; else S.sel = [i];
  dirty = true; panelsUI(); }
// the list: a name selects just that part; its box adds it to the selection or takes it out
for (const l of LISTS) {
  l.addEventListener('click', e => { const b = e.target.closest('[data-only]'); if (b) select(+b.dataset.only, e.shiftKey || e.ctrlKey || e.metaKey); });
  l.addEventListener('change', e => { const c = e.target.closest('[data-p]'); if (c) select(+c.dataset.p, true); }); }
function selectAll() { if (!ASM) return; S.sel = ASM.parts.map((_, i) => i); dirty = true; panelsUI(); }
for (const b of document.querySelectorAll('.selall')) b.addEventListener('click', selectAll);
$('explode').addEventListener('change', e => { S.explode = e.target.checked; update(); });
// isolate: only the selected parts, and the view turns about them
$('isolate').addEventListener('change', e => { isolate = e.target.checked;
  if (isolate && S.sel.length) { const B = S.sel.map(i => ASM.parts[i].box), mn = [0,1,2].map(k => Math.min(...B.map(b => b.min[k]))), mx = [0,1,2].map(k => Math.max(...B.map(b => b.max[k])));
    S.tgt = mn.map((x, k) => (x + mx[k])/2); S.cam.d = Math.max(ASM.size*.4, Math.max(...mx.map((x, k) => x - mn[k]))*2.1); }
  else { S.tgt = [...ASM.centre]; S.cam.d = ASM.size*2.1; }
  dirty = true; });
// views: a view cube on each (the assembly's world axes, the log's own), home, and the whole log
const orbitBy = (C, dx, dy) => { C.a -= dx*.008; C.e = Math.min(1.5, Math.max(-1.5, C.e + dy*.008)); dirty = true; };
const acube = makeCube($('acube'), ['Right', 'Left', 'Back', 'Front', 'Top', 'Bottom'], () => S.cam, d => tween(S.cam, d, () => dirty = true), (dx, dy) => orbitBy(S.cam, dx, dy));
const lcube = makeCube($('lcube'), ['End', 'End', 'Side', 'Side', 'Top', 'Base'], () => S.lcam, d => tween(S.lcam, d, () => dirty = true), (dx, dy) => orbitBy(S.lcam, dx, dy));
$('v-home').addEventListener('click', () => { if (!ASM) return; Object.assign(S.cam, {a: -1.1, e: .38}); S.tgt = [...ASM.centre]; dirty = true; });
$('l-home').addEventListener('click', () => { if (!ASM) return; Object.assign(S.lcam, {a: -2.2, e: .5}); S.ltgt = blockCentre(); dirty = true; });
$('l-all').addEventListener('click', () => { Object.assign(S.lcam, {a: -2.2, e: .45, d: 1500*S.k}); S.ltgt = [0, 0, 0]; S.bark = true; update(); });

// open / drop
$('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
let dragN = 0;
addEventListener('dragenter', e => { if (![...e.dataTransfer.types].includes('Files')) return; dragN++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragN = 0; $('drop').hidden = true; openFile(e.dataTransfer.files[0]); });

// ---------- picking: click a part in either view ----------
function pickAt(R, items, x, y) {
  const v = R.lastView; if (!v) return null; const r = R.canvas.getBoundingClientRect();
  const nx = (x - r.left)/r.width*2 - 1, ny = 1 - (y - r.top)/r.height*2, Vi = invFull(v.V);
  const un = (z) => { const p = [nx, ny, z, 1], o = [0,1,2,3].map(i => Vi[4*i]*p[0] + Vi[4*i+1]*p[1] + Vi[4*i+2]*p[2] + Vi[4*i+3]*p[3]); return o.slice(0, 3).map(t => t/o[3]); };
  const a = un(-1), b = un(1); let best = null;
  for (const it of items) { if (it.i == null) continue; const Mi = inv4(it.M), o = xf(Mi, a), e = xf(Mi, b), d = [e[0]-o[0], e[1]-o[1], e[2]-o[2]];
    const p = ASM.parts[it.i]; if (!rayBox(o, d, p.box)) continue;
    for (let t = 0; t < p.f.length; t += 3) { const h = rayTri(o, d, p.v, p.f, t); if (h < (best?.h ?? Infinity)) best = {h, i: it.i, t: t/3}; } }
  return best;
}

// ---------- move / rotate handles in the log view (after PrusaSlicer's) ----------
// M / R or the buttons pick the tool (again, or Esc, puts it away); drag an arrow to move the selection along that
// axis (Shift: 10× finer), a ring to turn it (snaps on the spokes and on the scale; Esc while dragging cancels)
let gmode = null;   // 'move', 'rot', or null: no handles until the user picks a tool; it stays picked across selections
const gz = {hover: null, drag: null, L: null, G: null}, gcv = $('lgiz'), gctx = gcv.getContext('2d');
function gizmoUI() { $('g-move').setAttribute('aria-pressed', gmode === 'move'); $('g-rot').setAttribute('aria-pressed', gmode === 'rot'); dirty = true; }
function setMode(m) { gmode = gmode === m ? null : m; gz.hover = null; logR.canvas.style.cursor = ''; gizmoUI(); }
$('g-move').addEventListener('click', () => setMode('move')); $('g-rot').addEventListener('click', () => setMode('rot'));
const selGeom = () => { const b = selBox(); return {c: b.c, half: b.hi.map((x, j) => (x - b.lo[j])/2)}; };
function drawGizmo() {
  const dpr = Math.min(devicePixelRatio, 2), W = gcv.clientWidth, H = gcv.clientHeight;
  if (gcv.width !== Math.round(W*dpr) || gcv.height !== Math.round(H*dpr)) { gcv.width = Math.round(W*dpr); gcv.height = Math.round(H*dpr); }
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0); gctx.clearRect(0, 0, W, H); gz.L = null;
  if (!ASM || !S.sel.length || !S.boards || !gmode || !logR.lastView) return;
  const d = gz.drag, G = gz.G = GZ.viewOf(logR.lastView, logR.canvas);
  const L = gz.L = GZ.layout(G, gmode, d && gmode === 'rot' ? d.sel : selGeom());   // a turn keeps the ring it started with
  GZ.draw(gctx, G, L, {hover: gz.hover, drag: d && {j: d.j, th0: d.th0, dth: d.deg*Math.PI/180}});
  if (d?.text) GZ.label(gctx, G, d.x, d.y, d.text);
}
const rel = e => { const r = logR.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function grab(e) {   // pointerdown on the log view: true when a handle takes the drag
  if (!gz.L || e.button !== 0) return false; const [x, y] = rel(e), h = GZ.hit(gz.L, x, y, e.pointerType === 'touch' ? 14 : 7); if (!h) return false;
  const L = gz.L, from = S.sel.map(i => ({Q: [...S.place[i].Q], t: [...S.place[i].t]})), d = {id: e.pointerId, j: h.j, c: L.c, from, x, y, deg: 0};
  if (gmode === 'move') { const t = GZ.axisParam(gz.G, L.c, h.j, x, y); if (t == null) return false; Object.assign(d, {last: t, tot: 0}); }
  else { const a = GZ.ringAngle(gz.G, L.c, h.j, x, y), th0 = a ? a.th : GZ.ringNearest(L, h.j, x, y);
    Object.assign(d, {sel: selGeom(), R: L.R, k: L.k, th0, last: th0, raw: 0, plane: !!a, tan: a ? null : GZ.ringTangent(gz.G, L.c, h.j, L.R, th0)}); }
  gz.drag = d; gz.hover = null; dirty = true; return true;
}
function dragTo(e) {
  const d = gz.drag, [x, y] = rel(e), G = gz.G;
  if (gmode === 'move') { const t = GZ.axisParam(G, d.c, d.j, x, y); if (t == null) return;
    d.tot += (t - d.last)*(e.shiftKey ? .1 : 1); d.last = t;
    S.sel.forEach((i, n) => { const pl = S.place[i]; pl.t = [...d.from[n].t]; pl.t[d.j] += d.tot; }); chkDirty = true;
    const v = SGN[d.j]*d.tot; d.text = `${MOVE[d.j][1]} ${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)} mm`; }
  else { if (d.plane) { const a = GZ.ringAngle(G, d.c, d.j, x, y); if (!a) return;
      d.raw += ((a.th - d.last + 3*Math.PI) % (2*Math.PI)) - Math.PI; d.last = a.th; d.deg = GZ.snapTurn(d.raw, a.len, d.R, d.k); }
    else { const T = d.tan, l2 = T[0]*T[0] + T[1]*T[1] || 1; d.raw += ((x - d.x)*T[0] + (y - d.y)*T[1])/l2; d.deg = d.raw*180/Math.PI; }
    turnSel(axisRot(d.j, d.deg), d.c, d.from); d.text = `${fmt(d.deg.toFixed(1))}°`; }
  d.x = x; d.y = y; dirty = true;
}
function drop(cancel) { const d = gz.drag; if (!d) return; gz.drag = null;
  if (cancel) S.sel.forEach((i, n) => { S.place[i].Q = d.from[n].Q; S.place[i].t = d.from[n].t; });
  update(); if (!cancel) commit(); }
function hoverAt(e) { if (gz.drag || e.buttons) return; const h = gz.L && GZ.hit(gz.L, ...rel(e), e.pointerType === 'touch' ? 14 : 7);
  if (h?.j !== gz.hover?.j) { gz.hover = h; dirty = true; logR.canvas.style.cursor = h ? 'pointer' : ''; } }
{ const c = $('logv');
  c.addEventListener('pointermove', e => gz.drag?.id === e.pointerId ? dragTo(e) : hoverAt(e));
  c.addEventListener('pointerup', e => { if (gz.drag?.id === e.pointerId) drop(false); });
  c.addEventListener('pointercancel', e => { if (gz.drag?.id === e.pointerId) drop(true); });
  c.addEventListener('pointerleave', () => { if (gz.hover && !gz.drag) { gz.hover = null; dirty = true; c.style.cursor = ''; } }); }
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, dialog, #lopts')) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') { if (gz.drag) drop(true); else if (gmode) setMode(gmode); }
  else if ((k === 'm' || k === 'r') && ASM && S.sel.length && S.boards && !gz.drag) setMode(k === 'm' ? 'move' : 'rot');
});

// ---------- orbit / pan / zoom ----------
function orbit(c, cam, tgt, lim, onClick, grab) {
  const pts = new Map(); let pinch = 0, mid = null, panning = false, moved = 0;
  const pan = (dx, dy) => { const C = cam(), T = tgt(), k = 2*C.d*Math.tan(.25)/c.clientHeight;
    const f = [-Math.cos(C.e)*Math.cos(C.a), -Math.cos(C.e)*Math.sin(C.a), -Math.sin(C.e)];
    let r = [f[1], -f[0], 0]; const rl = Math.hypot(...r) || 1; r = r.map(x => x/rl);
    const u = [r[1]*f[2]-r[2]*f[1], r[2]*f[0]-r[0]*f[2], r[0]*f[1]-r[1]*f[0]];
    for (let i = 0; i < 3; i++) T[i] += (-r[i]*dx + u[i]*dy)*k; };
  c.addEventListener('pointerdown', e => { if (e.button === 1) e.preventDefault(); c.setPointerCapture(e.pointerId);
    if (!pts.size && grab?.(e)) return;   // a handle took it
    pts.set(e.pointerId, [e.clientX, e.clientY]); panning = e.button === 1 || e.shiftKey; mid = null; pinch = 0; moved = 0; });
  c.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; const [x, y] = pts.get(e.pointerId), C = cam();
    moved += Math.abs(e.clientX - x) + Math.abs(e.clientY - y);
    if (pts.size === 1) { if (panning) pan(e.clientX-x, e.clientY-y); else { C.a -= (e.clientX-x)*.008; C.e = Math.min(1.5, Math.max(-1.5, C.e + (e.clientY-y)*.008)); } }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) { const [p, q] = [...pts.values()], d = Math.hypot(p[0]-q[0], p[1]-q[1]), m = [(p[0]+q[0])/2, (p[1]+q[1])/2]; const [lo, hi] = lim();
      if (pinch) C.d = Math.min(hi, Math.max(lo, C.d*pinch/d)); pinch = d; if (mid) pan(m[0]-mid[0], m[1]-mid[1]); mid = m; }
    dirty = true; });
  const up = e => { if (pts.size === 1 && moved < 5 && e.type === 'pointerup' && e.button === 0) onClick(e.clientX, e.clientY, e); pts.delete(e.pointerId); pinch = 0; mid = null; };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  c.addEventListener('auxclick', e => e.preventDefault());
  c.addEventListener('wheel', e => { e.preventDefault(); const C = cam(), [lo, hi] = lim(); C.d = Math.min(hi, Math.max(lo, C.d*Math.exp(e.deltaY*.001))); dirty = true; }, {passive: false});
  new ResizeObserver(() => dirty = true).observe(c);
}

// ---------- layout: tabs and the view switch (remembered in this browser) ----------
const UIK = 'woodshop.ui.v2', UI = {tab: 'parts', view: matchMedia('(max-width:820px)').matches ? 'asm' : 'both', ...LS.get(UIK, {})};
const TABS = [...document.querySelectorAll('[role=tab]')];
function showTab(id, focus) {
  for (const t of TABS) { const on = t.id === 'tab-' + id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; if (on && focus) t.focus(); }
  UI.tab = id; LS.set(UIK, UI); exportTab(); }
for (const t of TABS) {
  t.addEventListener('click', () => showTab(t.id.slice(4)));
  t.addEventListener('keydown', e => { const i = TABS.indexOf(t), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); const on = TABS.filter(x => !x.hidden), j = on.indexOf(t); showTab(on[(j + d + on.length) % on.length].id.slice(4), true); } }); }
function showView(v) { $('views').dataset.view = v; for (const b of $('viewsw').children) b.setAttribute('aria-pressed', b.dataset.v === v); UI.view = v; LS.set(UIK, UI); dirty = true; viewTab(); }
// the sheet's View tab (phone, upright) holds the log view's cuts: there only while the log view is showing
function viewTab() {
  const off = !matchMedia('(max-width:820px) and (orientation:portrait)').matches || UI.view === 'asm';
  $('tab-view').hidden = off; if (off && UI.tab === 'view') showTab('log');
}
for (const b of $('viewsw').children) b.addEventListener('click', () => showView(b.dataset.v));
showTab(TABS.some(t => t.id === 'tab-' + UI.tab) ? UI.tab : 'parts'); showOpts(UI.drawer ?? !matchMedia('(max-width:820px)').matches); gizmoUI(); showView(['asm', 'both', 'log'].includes(UI.view) ? UI.view : 'both');

// ---------- phone, upright: the controls are a bottom sheet with three heights; the cut controls are its View tab ----------
const phone = matchMedia('(max-width:820px) and (orientation:portrait)'), small = matchMedia('(max-width:820px)');
const SHEETS = ['peek', 'half', 'full'];
function sheetPx(name) {
  const app = $('app'), avail = app.clientHeight - $('top').offsetHeight;
  const peek = $('grab').offsetHeight + document.querySelector('[role=tablist]').offsetHeight + 2;
  return Math.round(name === 'peek' ? peek : name === 'full' ? Math.max(peek, avail - 150) : Math.max(peek, avail*.5));
}
function setSheet(name, px) {
  if (!phone.matches) { $('app').style.removeProperty('--sheet'); return; }
  if (name) { UI.sheet = name; LS.set(UIK, UI); }
  $('app').style.setProperty('--sheet', (px ?? sheetPx(UI.sheet)) + 'px'); dirty = true;
}
function phoneLayout() {
  const on = phone.matches;
  (on ? $('tp-view') : $('lopts').firstElementChild).append($('cuts'));
  viewTab();
  if (small.matches && UI.view === 'both') showView('asm');
  if (!SHEETS.includes(UI.sheet)) UI.sheet = 'half';
  setSheet();
}
phone.addEventListener('change', phoneLayout); small.addEventListener('change', phoneLayout);
addEventListener('resize', () => setSheet());
phoneLayout();
// drag the handle to any height; letting go snaps to the nearest of the three. A tap steps up (full: back to peek).
{ const g = $('grab'); let y0 = 0, h0 = 0, moved = false;
  g.addEventListener('pointerdown', e => { if (!phone.matches) return; g.setPointerCapture(e.pointerId); y0 = e.clientY; h0 = $('panel').offsetHeight; moved = false; $('app').classList.add('dragging'); });
  g.addEventListener('pointermove', e => { if (!g.hasPointerCapture(e.pointerId)) return; const dy = y0 - e.clientY; if (Math.abs(dy) > 4) moved = true;
    if (moved) setSheet(null, Math.min(sheetPx('full'), Math.max(sheetPx('peek'), h0 + dy))); });
  const up = e => { if (!g.hasPointerCapture(e.pointerId)) return; g.releasePointerCapture(e.pointerId); $('app').classList.remove('dragging');
    if (!moved) return;
    const h = $('panel').offsetHeight; setSheet(SHEETS.reduce((a, b) => Math.abs(sheetPx(b) - h) < Math.abs(sheetPx(a) - h) ? b : a)); };
  g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  g.addEventListener('click', () => { if (!moved) setSheet(SHEETS[(SHEETS.indexOf(UI.sheet) + 1) % 3]); moved = false; });
  // a tab picked while the sheet only peeks opens it to half
  for (const t of TABS) t.addEventListener('click', () => { if (phone.matches && UI.sheet === 'peek') setSheet('half'); });
}

// ---------- colours: the palette button in either view opens them ----------
// e / l: earlywood / latewood bands, o: outside the log, s: selected parts, u: parts not selected (log view)
const COLDEF = {e: '#b5835a', l: '#986a44', o: '#7d7d7d', s: '#8ff0a4', u: '#62a0ea'}, CK = 'woodshop.colors.v1', HEX = /^#[0-9a-f]{6}$/i;
const hexrgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i+2), 16)/255);
let COL = {...COLDEF}; { const c = LS.get(CK, LS.get('kumikoTuner.colors.v1', null)) || {}; for (const k in COLDEF) if (HEX.test(c[k])) COL[k] = c[k]; }
function setColours(c, keep = true) {
  COL = {...c}; colors = {early: hexrgb(COL.e), late: hexrgb(COL.l), out: hexrgb(COL.o)};
  for (const k in COLDEF) $('col_'+k).value = COL[k];
  for (const k of 'elo') $('sw_'+k).style.background = COL[k];
  dis($('col_reset'), Object.keys(COLDEF).every(k => COL[k] === COLDEF[k])); if (keep) LS.set(CK, COL); dirty = true;
}
for (const k in COLDEF) $('col_'+k).addEventListener('input', e => setColours({...COL, [k]: e.target.value}));
$('col_reset').addEventListener('click', () => setColours(COLDEF));
setColours(COL, false);
// the popover sits in the view whose button opened it
const pop = $('colpop'); let popBtn = null;
function showPop(b) { if (popBtn) popBtn.setAttribute('aria-expanded', false);
  if (!b || b === popBtn) { pop.hidden = true; const was = popBtn; popBtn = null; if (b) b.focus(); return was; }
  b.closest('.pane').append(pop); pop.hidden = false; popBtn = b; b.setAttribute('aria-expanded', true); pop.querySelector('input').focus(); }
for (const b of document.querySelectorAll('.palb')) b.addEventListener('click', () => showPop(b));
$('colclose').addEventListener('click', () => showPop(popBtn));
pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); showPop(popBtn); } });
document.addEventListener('pointerdown', e => { if (popBtn && !e.target.closest('#colpop, .palb')) showPop(null); });

// ---------- menu and dialogs ----------
const menu = $('menu'), menub = $('menub');
// desktop: the actions sit in the header; phone: they fold into the menu button
const narrow = matchMedia('(max-width:820px)');
const menuShow = on => { menu.hidden = !on; menub.setAttribute('aria-expanded', on); if (on && narrow.matches) menu.querySelector('button').focus(); };
let opener = null;
menub.addEventListener('click', () => menuShow(menu.hidden));
menu.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; menuShow(false); opener = narrow.matches ? menub : b;
  if (b.dataset.act === 'open') return $('file').click();
  const d = $(b.dataset.open);
  if (d.id === 'dsave') { $('sname').value = curName; $('snames').innerHTML = savedList().map(x => `<option value="${esc(x.name)}">`).join(''); }
  if (d.id === 'dload') { armed = null; $('loadnote').textContent = ''; savedUI(); }
  d.showModal(); d.querySelector('input,#saved .pick,.btn')?.focus(); if (d.id === 'dsave') $('sname').select(); });
menu.addEventListener('keydown', e => { const it = [...menu.querySelectorAll('button')], i = it.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); it[(i + (e.key === 'ArrowDown' ? 1 : it.length-1)) % it.length].focus(); }
  else if (e.key === 'Escape') { menuShow(false); menub.focus(); } });
document.addEventListener('pointerdown', e => { if (!menu.hidden && !e.target.closest('#menu, #menub')) menuShow(false); });
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { const r = d.getBoundingClientRect();
    const out = e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    if (out || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => opener?.focus()); }

// ---------- slider drags: Shift fine-tunes (10x slower) ----------
document.addEventListener('mousedown', e => {
  const r = e.target; if (e.button !== 0 || !r.matches?.('.row input[type=range]') || r.matches(':disabled')) return;
  e.preventDefault(); r.focus();
  const min = +r.min, max = +r.max, st = r.step, box = r.getBoundingClientRect(), track = Math.max(box.width - 16, 1);
  let v = +r.value, lx = e.clientX;
  const put = () => { r.step = 'any'; r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); r.step = st; };
  if (!e.shiftKey) { const at = min + (e.clientX - box.left - 8)/track*(max - min), thumb = box.left + 8 + (v - min)/(max - min)*track;
    if (Math.abs(e.clientX - thumb) > 10) { v = Math.min(max, Math.max(min, +(Math.round(at/st)*st).toFixed(4))); put(); } }
  let raw = v;
  const move = m => { raw = Math.min(max, Math.max(min, raw + (m.clientX - lx)/track*(max - min)*(m.shiftKey ? .1 : 1))); lx = m.clientX;
    v = m.shiftKey ? raw : Math.min(max, Math.max(min, +(Math.round(raw/st)*st).toFixed(4))); put(); };
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); r.dispatchEvent(new Event('change', {bubbles: true})); };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
});
// type a value: click the number beside a slider
function editValue(out) {
  const r = $(out.id.slice(0, -1)); if (!r || r.matches(':disabled') || out.hidden) return;
  const box = document.createElement('input'); box.type = 'number'; box.className = 'num'; box.step = 'any';
  box.value = +(+r.value).toFixed(3); box.setAttribute('aria-label', (r.labels?.[0]?.textContent || 'Value').trim() + ` (${r.min} to ${r.max})`);
  out.hidden = true; out.after(box); box.focus(); box.select();
  let done = false;
  const finish = ok => { if (done) return; done = true; const v = parseFloat(box.value); box.remove(); out.hidden = false;
    if (ok && isFinite(v)) { const st = r.step; r.step = 'any'; r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); r.dispatchEvent(new Event('change', {bubbles: true})); r.step = st; }
    out.focus(); };
  box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
  box.addEventListener('blur', () => finish(true));
}
document.addEventListener('click', e => { const o = e.target.closest('.row output'); if (o) editValue(o); });
document.addEventListener('keydown', e => { const o = e.target.closest?.('.row output'); if (o && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); editValue(o); } });

// ---------- export: top finish, fuzzy skin, excluded faces, the 3MF ----------
const FUZZ = [['fuzz','Thickness',0,.5,.01,'mm'],['pdist','Point distance',.2,2,.05,'mm']];
$('slicer').innerHTML = Object.entries(SLICERS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
$('slicer').value = SLICERS[UI.slicer] ? UI.slicer : 'prusa';
$('slicer').addEventListener('change', e => { UI.slicer = e.target.value; LS.set(UIK, UI); });
$('finish').innerHTML = '<option value="" hidden>Mixed</option>' + Object.entries(FINISHES).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('');
$('fuzzctl').innerHTML = FUZZ.map(g => slider(g, EXPORT_DEF[g[0]], 'e_')).join('');
$('faces').innerHTML = '<option value="" hidden>Mixed</option>' + Object.entries(FACES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
// the controls show the selected parts' settings ("Mixed" / "mixed" where they differ); changing one sets it on all of them
function exportUI() {
  if (!ASM || !S.exp.length) return;
  if (!S.sel.length) { $('finish').selectedIndex = $('faces').selectedIndex = -1; $('fuzzctl').classList.remove('off'); $('merge').checked = $('merge').indeterminate = false;
    for (const [k] of FUZZ) $('e_'+k+'o').textContent = '–'; return; }
  const X = S.sel.map(i => S.exp[i]), same = k => X.every(x => x[k] === X[0][k]);
  $('finish').value = same('finish') ? X[0].finish : ''; $('faces').value = same('faces') ? X[0].faces : '';
  $('merge').indeterminate = !same('merge'); $('merge').checked = same('merge') && X[0].merge;
  const plain = X.every(x => x.finish === 'none'); dis($('merge'), plain); dis($('mergetog'), plain);
  const off = X.every(x => x.faces === 'none'); $('fuzzctl').classList.toggle('off', off); dis($('fuzzctl'), off);
  for (const [k,,,,,u] of FUZZ) { const el = $('e_'+k); if (document.activeElement !== el) el.value = X[0][k];
    $('e_'+k+'o').textContent = same(k) ? fmt(X[0][k]) + unit(u) : 'mixed'; }
}
const setExp = (k, v) => { for (const i of S.sel) S.exp[i] = {...S.exp[i], [k]: v}; };
for (const k of ['finish', 'faces']) $(k).addEventListener('change', e => { setExp(k, e.target.value); exportUI(); commit(); });
$('merge').addEventListener('change', e => { setExp('merge', e.target.checked); exportUI(); commit(); });
for (const [k,,,,,u] of FUZZ) {
  $('e_'+k).addEventListener('input', e => { setExp(k, +e.target.value); $('e_'+k+'o').textContent = fmt(e.target.value) + unit(u); });
  $('e_'+k).addEventListener('change', () => { exportUI(); commit(); }); }
// the joints: found once per assembly, shown on the export tab
function loadContacts() {
  if (!ASM) return Promise.resolve(); const a = ASM;
  return a.contactsP ||= work('contacts', {}).then(r => { if (ASM !== a) return; a.contacts = r; r.forEach((m, i) => asmR.setOverlay('j'+i, m)); dirty = true; });
}
// where the fuzzy skin goes: worked out again (in the worker) when the placement, exclusions or settings change
let fuzzKey = '', fuzzBusy = false;
async function refreshFuzz() {
  if (!ASM || UI.tab !== 'export' || fuzzBusy) return; const key = JSON.stringify([S.place, S.keep, S.exp, S.print]); if (key === fuzzKey) return;
  fuzzBusy = true; const a = ASM;
  try { await loadContacts(); const r = await work('fuzz', {place: S.place, keep: S.keep, exp: S.exp, prints: S.print?.prints});
    if (ASM === a) { fuzzKey = key; r.forEach((f, i) => asmR.setOverlay('z'+i, {v: a.contacts[i].v, f})); dirty = true; } }
  finally { fuzzBusy = false; }
  refreshFuzz();   // catch up with changes made meanwhile
}
function exportTab() { const on = UI.tab === 'export';
  for (const s of document.querySelectorAll('.xk')) s.hidden = !on;
  if (!on && marking) markMode(false); refreshFuzz(); dirty = true; }
function markMode(on) { marking = on; $('kmark').checked = on; $('gl').classList.toggle('marking', on); }
$('kmark').addEventListener('change', e => markMode(e.target.checked));
$('kclear').addEventListener('click', () => { S.keep = {}; keepUI(); commit(); });
// the print layout: the file as it is printed; each part is found in it by shape
$('pload').addEventListener('click', () => $('pfile').click());
$('pfile').addEventListener('change', async e => { const file = e.target.files[0]; e.target.value = ''; if (!file || !ASM) return;
  const a = ASM; status(`Reading ${file.name}…`);
  try { const r = await work('print', {name: file.name, buf: await file.arrayBuffer()}); if (ASM !== a) return;
    const n = r.prints.filter(Boolean).length;
    if (!n) return status(`None of the parts is in ${file.name}.`, true);
    S.print = {name: r.name, prints: r.prints}; printUI(); commit();
    const miss = ASM.parts.filter((_, i) => !r.prints[i]).map(p => p.name);
    status(miss.length ? `Not in ${file.name}, so printed as in the log: ${miss.join(', ')}.` : ''); }
  catch (err) { status('Could not open that file: ' + (err.message || err), true); console.error(err); } });
$('pclear').addEventListener('click', () => { S.print = null; printUI(); commit(); });
const PTIP = 'Open the file as you print it (a print-in-place plate, parts turned for printing). Each part prints in its pose there, the rings still come from where it sits in the log, and parts in one object of that file stay one object';
function printUI() { if (!ASM) return; const p = S.print, n = p ? p.prints.filter(Boolean).length : 0;
  $('pload').textContent = p ? p.name : 'Open…';
  $('pload').title = p ? `${p.name}: ${n} of ${ASM.parts.length} part${ASM.parts.length > 1 ? 's' : ''} print as laid out there. Click to open another` : PTIP;
  dis($('pclear'), !p); }
// a face = the triangles reached from the clicked one across edges that bend less than 25°
function faceOf(i, t0) {
  const p = ASM.parts[i], f = p.f, v = p.v;
  if (!ASM.adj[i]) { const E = new Map(), A = Array.from({length: f.length/3}, () => []);
    for (let t = 0; t < f.length/3; t++) for (let j = 0; j < 3; j++) { const a = f[3*t+j], b = f[3*t+(j+1)%3], key = a < b ? a+','+b : b+','+a, o = E.get(key);
      if (o === undefined) E.set(key, t); else { A[t].push(o); A[o].push(t); } }
    ASM.adj[i] = A; }
  const nrm = t => { const a = 3*f[3*t], b = 3*f[3*t+1], c = 3*f[3*t+2], e1 = [v[b]-v[a], v[b+1]-v[a+1], v[b+2]-v[a+2]], e2 = [v[c]-v[a], v[c+1]-v[a+1], v[c+2]-v[a+2]];
    const n = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]], l = Math.hypot(...n) || 1; return n.map(x => x/l); };
  const seen = new Set([t0]), q = [t0], cos = Math.cos(25*Math.PI/180);
  while (q.length) { const t = q.pop(), n = nrm(t);
    for (const o of ASM.adj[i][t]) { if (seen.has(o)) continue; const m = nrm(o); if (n[0]*m[0] + n[1]*m[1] + n[2]*m[2] >= cos) { seen.add(o); q.push(o); } } }
  return [...seen];
}
function toggleKeep(i, t) {
  const cur = new Set(S.keep[i] || []), face = faceOf(i, t), on = !cur.has(t);
  for (const x of face) on ? cur.add(x) : cur.delete(x);
  if (cur.size) S.keep[i] = [...cur].sort((a, b) => a - b); else delete S.keep[i];
  keepUI(); commit();
}
function keepUI() { if (!ASM) return;
  ASM.parts.forEach((p, i) => { const ts = S.keep[i]; if (!ts?.length) return asmR.setOverlay('k'+i, null);
    const f = new Uint32Array(3*ts.length); ts.forEach((t, j) => f.set(p.f.subarray(3*t, 3*t+3), 3*j)); asmR.setOverlay('k'+i, {v: p.v, f}); });
  const n = Object.keys(S.keep).length; $('kcount').textContent = n ? `on ${n} part${n > 1 ? 's' : ''}` : 'none';
  dis($('kclear'), !n); dirty = true; }
$('export').addEventListener('click', async () => {
  const b = $('export'); dis(b, true);
  try {
    status('Building the export…');
    const r = await work('export', {place: S.place, k: S.k, proc: S.proc, keep: S.keep, opts: S.exp, slicer: $('slicer').value, prints: S.print?.prints}, (i, n) => status(`Building part ${i+1} of ${n}…`));
    const url = URL.createObjectURL(new Blob([r.buf], {type: 'model/3mf'})), a = document.createElement('a');
    a.href = url; a.download = `${ASM.name} (woodshop).3mf`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (r.notes.length) { status(`Exported. No recess on ${r.notes.join(', ')}: the fuzz may stand proud there.`, true); setTimeout(() => status(''), 9000); }
    else status('');
  } catch (err) { status('Export failed: ' + (err.message || err), true); console.error(err); }
  finally { dis(b, false); }
});

// ---------- history (this session) and saved layouts (this browser, per assembly) ----------
let curName = '';   // the saved layout this one came from (or was last saved as)
const SK = 'woodshop.saved.v3', LASTK = 'woodshop.last.v3', HMAX = 100;
let H = {list: [], idx: -1};
const snap = () => JSON.parse(JSON.stringify({place: S.place, keep: S.keep, exp: S.exp, print: S.print, k: S.k, how: S.how, proc: S.proc, stamp}));
// older saves may hold 'balanced' or 'compact': both are now stacked
function restore(st) { const c = JSON.parse(JSON.stringify(st)); S.place = c.place; S.keep = c.keep || {}; S.print = c.print?.prints?.length === c.place.length ? c.print : null; S.exp = c.place.map((_, i) => ({...EXPORT_DEF, ...c.exp?.[i]})); S.k = c.k; S.how = c.how === 'flat' ? 'flat' : 'stacked'; S.proc = {...PDEF, ...c.proc}; stamp = c.stamp;
  S.sel = S.sel.filter(i => i < S.place.length);
  LOG = genLog(S.proc); logVer++; chkDirty = true; keepUI(); printUI(); }
function commit() {
  const st = snap(), js = JSON.stringify(st); if (H.list[H.idx] && JSON.stringify(H.list[H.idx]) === js) return;
  H.list = H.list.slice(0, H.idx + 1); H.list.push(st); if (H.list.length > HMAX) H.list.shift(); H.idx = H.list.length - 1;
  LS.set(LASTK, {asm: ASM.key, state: st}); histUI(); refreshFuzz();
}
function step(d) { const i = H.idx + d; if (i < 0 || i >= H.list.length) return; H.idx = i; restore(H.list[i]); LS.set(LASTK, {asm: ASM.key, state: H.list[i]}); histUI(); update(); }
function histUI() { dis($('undo'), H.idx <= 0); dis($('redo'), H.idx >= H.list.length - 1); }
$('undo').addEventListener('click', () => step(-1)); $('redo').addEventListener('click', () => step(1));
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches?.('input[type=text], input[type=number], textarea')) return;
  const k = e.key.toLowerCase(); if (k === 'z') { e.preventDefault(); step(e.shiftKey ? 1 : -1); } else if (k === 'y') { e.preventDefault(); step(1); }
  else if (k === 'a' && !e.shiftKey && !document.querySelector('dialog[open]')) { e.preventDefault(); selectAll(); }   // Ctrl / Cmd+A: every part
});
const savedAll = () => LS.get(SK, []), savedList = () => savedAll().filter(x => x.asm === ASM?.key);
let armed = null;
function savedUI() {
  const L = savedList();
  $('saved').innerHTML = L.length ? L.map(x => `<li><button class="pick" data-load="${esc(x.name)}" title="Load this layout"><b>${esc(x.name)}</b><small>${esc(new Date(x.at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}))}</small></button>`
    + `<button class="ib del${armed === x.name ? ' armed' : ''}" data-del="${esc(x.name)}" aria-label="${armed === x.name ? 'Click again to delete' : 'Delete'} ${esc(x.name)}" title="${armed === x.name ? 'Click again to delete' : 'Delete'}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button></li>`).join('')
    : '<li class="note">Nothing saved yet</li>';
}
$('saveform').addEventListener('submit', e => { e.preventDefault();
  const name = $('sname').value.trim(); if (!name) { $('sname').focus(); return; } curName = name;
  const L = savedAll().filter(x => !(x.asm === ASM.key && x.name === name)); L.unshift({name, asm: ASM.key, at: Date.now(), state: snap()});
  if (LS.set(SK, L)) $('dsave').close(); else $('savenote').textContent = 'This browser would not store it (storage is full or blocked).'; });
$('saved').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.load != null) { const x = savedList().find(x => x.name === b.dataset.load); if (x) { restore(x.state); curName = x.name; commit(); update(); armed = null; $('dload').close(); return; } }
  else if (b.dataset.del != null) { const nm = b.dataset.del;
    if (armed === nm) { LS.set(SK, savedAll().filter(x => !(x.asm === ASM.key && x.name === nm))); armed = null; if (curName === nm) curName = ''; $('loadnote').textContent = `Deleted “${nm}”.`; }
    else { armed = nm; setTimeout(() => { if (armed === nm) { armed = null; savedUI(); } }, 3000); } }
  savedUI(); });

// ---------- start ----------
try {
  asmR = makeRenderer($('gl')); logR = makeRenderer($('logv'));
  const mod = e => e.shiftKey || e.ctrlKey || e.metaKey;
  orbit($('gl'), () => S.cam, () => S.tgt ||= [...(ASM?.centre || [0,0,0])], () => [ASM ? ASM.size*.4 : 20, ASM ? ASM.size*10 : 3000], (x, y, e) => { const h = pickAt(asmR, asmItems(), x, y); if (marking) { if (h) toggleKeep(h.i, h.t); } else select(h?.i, mod(e)); });
  orbit($('logv'), () => S.lcam, () => S.ltgt ||= blockCentre(), () => [40, 4000], (x, y, e) => { if (S.boards) select(pickAt(logR, logItems().items, x, y)?.i, mod(e)); }, grab);
  LOG = genLog(S.proc); requestAnimationFrame(frame);
  window.woodshop = {state: () => S, asm: () => ASM, gizmo: () => ({mode: gmode, L: gz.L}), checks: () => checks(), repack: () => repack().then(() => { commit(); update(); })};
  await openLast();
} catch (err) { status('Could not start: ' + (err.message || err), true); console.error(err); }
